import ts from 'typescript'
import { posix as path } from 'node:path'
import { pkg, expect, read, stat, walk, list } from './files.mjs'

export const api = 'assets/tenon-api.ts'
// Preview swaps source text only. Creator always sees the destination's .meta.
const previewSources = new Map([
  ['environment/mode.ts', 'environment/preview.ts'],
  ['preview/index.ts', 'preview/preview.ts'],
])
const previewOnly = new Set([...previewSources.values()].map((file) => file + '.meta'))
function at(node, message) {
  const file = node.getSourceFile()
  const pos = file.getLineAndCharacterOfPosition(node.getStart())
  throw Error(file.fileName + ':' + (pos.line + 1) + ':' + (pos.character + 1) + ' ' + message)
}
function parse(path, digests) {
  const file = ts.createSourceFile(path, read(path, digests), ts.ScriptTarget.Latest, true)
  const d = file.parseDiagnostics[0]
  if (d) at(ts.getTokenAtPosition(file, d.start), ts.flattenDiagnosticMessageText(d.messageText, ' '))
  return file
}
// Channel labels and object keys are data. Keep host references (including
// globalThis['wx'], computed keys and destructuring) inside their adapter.
function hostReference(node) {
  const parent = node.parent
  if (ts.isIdentifier(node)) return !(ts.isPropertyAssignment(parent) && parent.name === node)
  let expr = node
  while (ts.isOuterExpression(expr.parent)) expr = expr.parent
  const use = expr.parent
  return (
    (ts.isElementAccessExpression(use) && use.argumentExpression === expr) ||
    ts.isComputedPropertyName(use) ||
    ts.isBindingElement(use) ||
    (ts.isCallExpression(use) &&
      ts.isPropertyAccessExpression(use.expression) &&
      use.expression.expression.getText() === 'Reflect')
  )
}
function inspect(file, kind, target, reference) {
  const game = kind === 'game'
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node)) {
      const spec = ts.isImportTypeNode(node) ? node.argument.literal : node.moduleSpecifier
      if (spec) reference(spec.text, spec)
      else if (ts.isImportTypeNode(node)) at(node, 'Expected static import type')
    }
    if (
      ts.isImportEqualsDeclaration(node) ||
      (ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.text === 'require'))
    ) {
      if (!game) at(node, 'Use static relative imports')
      const arg = node.arguments?.[0]
      if (!arg || !ts.isStringLiteral(arg)) at(node, 'Cannot verify dynamic path')
      reference(arg.text, arg)
    }
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
      const key = node.text
      if (
        ['tt', 'wx'].includes(key) &&
        hostReference(node) &&
        !(kind === 'adapter' && key === (target === 'douyin' ? 'tt' : target === 'wechat' ? 'wx' : ''))
      )
        at(node, 'Host ' + key + ' belongs in its target adapter')
      if (
        kind === 'module' &&
        ts.isIdentifier(node) &&
        ['window', 'document', 'navigator', 'localStorage', 'process', 'Buffer', 'globalThis'].includes(key)
      )
        at(node, 'Use a driver for ' + key)
    }
    ts.forEachChild(node, visit)
  }
  if (!game && (file.referencedFiles.length || file.typeReferenceDirectives.length))
    at(file, 'Unsupported reference directive')
  visit(file)
}
export function inspectGame(file, exported) {
  inspect(parse(file), 'game', null, (spec, node) => {
    const dest = path.join(path.dirname(file), spec.replaceAll('\\', '/'))
    if (/tenon(?!-api(?:\.[jt]s)?$)(?:[/.]|$)/i.test(spec) || /^assets\/tenon(\/|$)/i.test(dest))
      at(node, 'Import Tenon only via assets/tenon-api.ts')
    if (!spec.startsWith('.') || dest.replace(/\.[jt]s$/, '') !== api.slice(0, -3)) return
    const decl = node.parent
    const clause = decl.importClause
    function requireExport(name) {
      if (!exported.has(name.text))
        at(name, 'Missing export "' + name.text + '" in ' + api + '. Add a named export or fix the import.')
    }
    if (clause?.name && !exported.has('default')) at(clause.name, 'Use a named import from ' + api)
    const bindings = clause?.namedBindings ?? decl.exportClause
    for (const item of bindings?.elements ?? []) requireExport(item.propertyName ?? item.name)
  })
}

export function graph(target, preview = false) {
  // Bind this plan to the exact bytes inspected, including any UTF-8 BOM.
  const digests = new Map()
  const entry = parse(api, digests)
  const outputs = new Map()
  const parsed = new Map([['/' + api, entry]])
  const visiting = [],
    done = new Set()
  const modules = pkg + '/modules'
  for (const dir of [modules, pkg + '/adapters', pkg + '/adapters/' + target]) stat(dir)
  const moduleNames = new Set(list(modules))
  const scripts = new Map()
  function collect(file, key, folder) {
    if (!folder && key.endsWith('.ts.meta') && !previewOnly.has(key)) scripts.set(key, file)
  }
  function scriptMetas() {
    // Reuse selected modules' asset walks. Inspect the rest only for serialized games.
    for (const id of moduleNames) {
      if (done.has(id) || outputs.has(id)) continue
      const dir = modules + '/' + id
      if (stat(dir)?.isDirectory()) walk(dir, (file, rel, folder) => collect(file, id + '/' + rel, folder))
    }
    return scripts
  }
  function put(rel, src) {
    expect(!outputs.has(rel) || outputs.get(rel) === src, rel + ': conflicting sources')
    expect(stat(src)?.isFile(), src + ': missing source or .meta, restore package')
    outputs.set(rel, src)
  }
  function include(rel, src, folder = false) {
    if (!folder) put(rel, src)
    put(rel + '.meta', src + '.meta')
  }
  function module(id, from) {
    if (visiting.includes(id)) at(from, 'Module cycle: ' + [...visiting, id].join(' -> '))
    if (done.has(id)) return
    visiting.push(id)
    const base = modules + '/' + id,
      adapter = pkg + '/adapters/' + target + '/' + id
    if (!moduleNames.has(id) || !stat(base)?.isDirectory()) at(from, 'Unknown module ' + id)
    include(id, base, true)
    const sources = new Set()
    function assets(root) {
      walk(root, (file, rel, folder) => {
        if (root === base) collect(file, id + '/' + rel, folder)
        if (!folder && rel.endsWith('.ts')) sources.add(file)
        if (/\.meta$/.test(rel)) return
        if (/\.(tsx?|[cm]?js)$/i.test(rel)) return
        include(id + '/' + rel, file, folder)
      })
    }
    assets(base)
    function follow(rel, node, privateFile = false) {
      const original = (privateFile ? adapter : base) + '/' + rel + '.ts'
      const dest = id + '/' + rel + '.ts'
      const alternate = preview && !privateFile && previewSources.get(dest)
      const file = alternate ? modules + '/' + alternate : original
      if (!sources.has(file)) at(node, 'Missing ' + target + ' source ' + file)
      if (outputs.has(dest)) {
        if (outputs.get(dest) !== file) at(node, 'Conflicting adapter file ' + dest)
        return
      }
      put(dest, file)
      put(dest + '.meta', original + '.meta')
      const ast = parse(file, digests)
      parsed.set('/assets/tenon/' + dest, ast)
      inspect(ast, privateFile ? 'adapter' : 'module', target, (ref, token) => {
        if (ref === 'cc') return
        if (/^\.\.\/[a-z][a-z0-9-]*\/index$/.test(ref) && !rel.includes('/')) {
          if (ref.split('/')[1] === id) at(token, 'Use ./index')
          module(ref.split('/')[1], token)
          return
        }
        const next = path.join(path.dirname(rel), ref)
        if (
          !/^\.\.?\/[\w./-]+$/.test(ref) ||
          next.startsWith('..') ||
          /(^|\/)(tests?|mock|__tests__)([./_-]|$)/.test(next)
        )
          at(token, 'Forbidden import ' + ref + '; use ../<id>/index or local files')
        if (!privateFile && ref === './driver' && next === 'driver') {
          if (!stat(adapter)) at(token, 'Missing ' + target + ' driver for ' + id)
          if (!sources.has(adapter + '/driver.ts')) assets(adapter)
          follow(next, token, true)
        } else follow(next, token, privateFile && next !== 'index')
      })
    }
    follow('index', from)
    visiting.pop()
    done.add(id)
  }
  const exported = new Set()
  for (const node of entry.statements) {
    if (
      !ts.isExportDeclaration(node) ||
      !node.exportClause ||
      !ts.isNamedExports(node.exportClause) ||
      !node.exportClause.elements.length ||
      node.attributes ||
      !node.moduleSpecifier ||
      !ts.isStringLiteral(node.moduleSpecifier)
    )
      at(node, 'Expected static named exports from ./tenon/<id>/index')
    const match = /^\.\/tenon\/([a-z][a-z0-9-]*)\/index$/.exec(node.moduleSpecifier.text)
    if (!match) at(node, 'Invalid module path, use ./tenon/<id>/index')
    for (const item of node.exportClause.elements) exported.add(item.name.text)
    module(match[1], node)
  }
  if (outputs.size) put('.meta', modules + '.meta')
  // Resolve aliases and type-only re-exports before the first generated file exists.
  const options = {
    noLib: true,
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    isolatedModules: true,
  }
  const host = ts.createCompilerHost(options)
  Object.assign(host, {
    getCurrentDirectory: () => '/',
    fileExists: (name) => parsed.has(name),
    directoryExists: () => true,
    getSourceFile: (name) => parsed.get(name),
    realpath: (name) => name,
  })
  for (const [key, ast] of parsed) ast.fileName = key
  const program = ts.createProgram(['/' + api], options, host)
  const diagnostics = [...program.getSemanticDiagnostics(entry)]
  for (const ast of parsed.values()) {
    if (ast === entry) continue
    // cc and standard library types are checked in Creator and CI. Local
    // missing exports and alias errors must fail before changing the game.
    for (const error of program.getSemanticDiagnostics(ast))
      if ([2305, 2303, 2459, 2614, 2724].includes(error.code)) diagnostics.push(error)
  }
  if (diagnostics.length) throw Error(ts.formatDiagnostics(diagnostics, host))
  const names = new Set()
  for (const key of outputs.keys()) {
    expect(!names.has(key.toLowerCase()), key + ': case conflict')
    names.add(key.toLowerCase())
  }
  return { files: outputs, exported, scriptMetas, digests }
}
