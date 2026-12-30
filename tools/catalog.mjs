import path from 'node:path'
import ts from 'typescript'
import { pkg, json, stat, list, read, expect } from './files.mjs'

const moduleRoot = pkg + '/modules'
const exporterRoot = pkg + '/adapters'
const targets = ['web', 'wechat', 'douyin']
const kinds = new Map([
  [ts.SyntaxKind.FunctionDeclaration, 'function'],
  [ts.SyntaxKind.ClassDeclaration, 'class'],
  [ts.SyntaxKind.InterfaceDeclaration, 'interface'],
  [ts.SyntaxKind.TypeAliasDeclaration, 'type'],
  [ts.SyntaxKind.VariableStatement, 'const'],
])

function clean(lines) {
  return lines.map((line) => line.replace(/^\s*\*\s?/, '').trim()).filter(Boolean)
}

/** Parse the structured contract block at the top of modules/<id>/index.ts. */
export function contract(source, id) {
  const match = /^\s*\/\*\*([\s\S]*?)\*\/\s*/.exec(source)
  const check = (ok, message) =>
    expect(
      ok,
      id + ': ' + message,
      'E_CONTRACT',
      'Restore the module contract and examples, then run node tools/catalog.mjs --check.',
    )
  check(match, 'missing contract comment at top of index.ts')
  const data = { summary: '', limits: [], examples: [], verify: '', keywords: [], support: {}, notes: {} }
  for (const line of clean(match[1].split(/\r?\n/))) {
    const tag = /^@(\w+)\b\s*(.*)$/.exec(line)
    if (!tag) continue
    const [, name, value] = tag
    if (name === 'summary' || name === 'verify') data[name] = value.trim()
    else if (name === 'keywords') data.keywords.push(...value.trim().split(/\s+/))
    else if (name === 'support') {
      const [platform, mode, ...note] = value.trim().split(/\s+/)
      check(
        targets.includes(platform) &&
          ['native', 'preview', 'conditional', 'unsupported'].includes(mode) &&
          !data.support[platform] &&
          note.length,
        'invalid or duplicate @support ' + value,
      )
      data.support[platform] = mode
      data.notes[platform] = note.join(' ')
    } else if (name === 'limit') data.limits.push(value.trim())
    else if (name === 'example') data.examples.push(value.trim())
  }
  check(data.summary, 'contract needs @summary')
  check(data.verify, 'contract needs @verify')
  check(data.limits.length && data.limits.every(Boolean), 'contract needs @limit')
  check(data.examples.length && data.examples.every(Boolean), 'contract needs @example')
  for (const file of data.examples) check(stat(pkg + '/' + file)?.isFile(), 'example does not exist: ' + file)
  return data
}

// Emit declarations in memory. This preserves inferred return types, overloads,
// member separators and class heritage without copying implementation bodies.
function declarations(files) {
  const output = new Map()
  // TypeScript normally skips declaration output for dependencies in node_modules.
  // Name re-export sources as roots too, including private files such as ui/view.ts.
  const roots = new Set(files.map((file) => path.resolve(file)))
  for (const file of roots) {
    const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest)
    for (const node of ast.statements)
      if (ts.isExportDeclaration(node) && node.moduleSpecifier?.text.startsWith('.'))
        roots.add(path.resolve(path.dirname(file), node.moduleSpecifier.text) + '.ts')
  }
  const options = {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.CommonJS,
    rootDirs: [moduleRoot, exporterRoot + '/web'],
    types: [],
    declaration: true,
    emitDeclarationOnly: true,
    strict: true,
    skipLibCheck: true,
    experimentalDecorators: true,
    newLine: ts.NewLineKind.LineFeed,
  }
  const program = ts.createProgram([...roots], options)
  const result = program.emit(undefined, (file, text, bom, error, inputs) => {
    if (inputs?.length === 1) output.set(path.resolve(inputs[0].fileName), text)
  })
  expect(
    !result.diagnostics.length,
    result.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('\n'),
    'E_DECLARATION',
    'Correct the reported module declarations and rerun the catalog check.',
  )
  return output
}

function exportsOf(file, emitted, cache) {
  file = path.resolve(file)
  if (cache.has(file)) return cache.get(file)
  const text = emitted ? emitted.get(file) : read(file)
  expect(
    text,
    'Missing declarations for ' + file,
    'E_DECLARATION',
    'Restore module files and check the installed TypeScript version.',
  )
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const result = new Map()
  cache.set(file, result)
  for (const node of ast.statements) {
    if (ts.isExportDeclaration(node)) {
      if (!node.moduleSpecifier || !node.exportClause || !ts.isNamedExports(node.exportClause)) continue
      const nested = exportsOf(
        path.resolve(path.dirname(file), node.moduleSpecifier.text) + '.ts',
        emitted,
        cache,
      )
      for (const item of node.exportClause.elements) {
        const name = item.propertyName?.text ?? item.name.text
        const original = nested.get(name)
        expect(
          original,
          'Missing re-export ' + name + ' in ' + file,
          'E_DECLARATION',
          'Check the module re-export.',
        )
        result.set(item.name.text, { ...original, name: item.name.text })
      }
      continue
    }
    if (
      !ts.canHaveModifiers(node) ||
      !ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue
    const kind = kinds.get(node.kind)
    if (!kind) continue
    const name = ts.isVariableStatement(node)
      ? node.declarationList.declarations[0].name.getText()
      : node.name.text
    const summary = node.jsDoc?.at(-1)?.comment ?? ''
    const signature = emitted
      ? [result.get(name)?.signature, node.getText()].filter(Boolean).join('\n')
      : undefined
    result.set(name, { name, kind, summary: typeof summary === 'string' ? summary : '', signature })
  }
  return result
}

function quickStarts() {
  const source = read(pkg + '/examples/quickstart.ts')
  const imports = source
    .split('\n')[0]
    .match(/\{(.*)\}/)[1]
    .split(',')
    .map((name) => name.trim())
  const examples = new Map()
  for (const match of source.matchAll(
    /^\/\/ @module ([\w-]+)\r?\n([\s\S]*?)(?=^\/\/ @module |(?![\s\S]))/gm,
  )) {
    const snippet = match[2].trim().replace('../modules/' + match[1] + '/index', './tenon-api')
    const cc = imports.filter((name) => new RegExp('\\b' + name.replace(/^type /, '') + '\\b').test(snippet))
    examples.set(match[1], (cc.length ? 'import { ' + cc.join(', ') + " } from 'cc'\n" : '') + snippet)
  }
  return examples
}

function filesOf(dir) {
  return list(dir)
    .filter((name) => name.endsWith('.ts'))
    .sort()
}

// Follow the same public module paths used by sync. Only inspect the requested
// module's dependency tree, so a simple list never has to build a TS program.
function prerequisites(file) {
  const paths = new Set([path.resolve(file)])
  const dependencies = new Set()
  let requiresCreatorTypes = false
  for (const source of paths) {
    for (const ref of ts.preProcessFile(read(source), true).importedFiles) {
      const name = ref.fileName
      if (name === 'cc') requiresCreatorTypes = true
      if (!name.startsWith('.') || name === './driver') continue
      const next = path.resolve(path.dirname(source), name + '.ts')
      if (!next.startsWith(path.resolve(moduleRoot) + path.sep) || !stat(next)?.isFile()) continue
      if (name.startsWith('../')) dependencies.add(name.split('/')[1])
      paths.add(next)
    }
  }
  return { dependencies: [...dependencies].sort(), requiresCreatorTypes }
}

/** Build the capability catalog from the installed module sources. */
export function catalog({ brief = false, detail } = {}) {
  const version = json(pkg + '/package.json').version
  const ids = list(moduleRoot).filter(
    (id) => !id.endsWith('.meta') && stat(moduleRoot + '/' + id)?.isDirectory(),
  )
  const files = ids.filter((id) => !detail || id === detail).map((id) => moduleRoot + '/' + id + '/index.ts')
  const emitted = !brief && files.length ? declarations(files) : undefined
  const cache = new Map()
  const examples = quickStarts()
  const modules = ids.map((id) => {
    const dir = moduleRoot + '/' + id
    const file = dir + '/index.ts'
    const source = read(file)
    const info = contract(source, id)
    const driver = /from\s+['"]\.\/driver['"]/.test(source)
    const buildTargets = targets.filter(
      (t) => !driver || stat(exporterRoot + '/' + t + '/' + id + '/driver.ts')?.isFile(),
    )
    const support = Object.fromEntries(
      targets.map((t) => [
        t,
        !buildTargets.includes(t) ? 'missing' : (info.support[t] ?? (driver ? 'native' : 'portable')),
      ]),
    )
    const usage = examples.get(id)
    expect(
      usage,
      id + ': missing minimal example',
      'E_CONTRACT',
      'Add a // @module section in examples/quickstart.ts.',
    )
    const selected = !detail || detail === id
    const exports = selected ? [...exportsOf(file, emitted, cache).values()] : []
    return {
      id,
      import: './tenon/' + id + '/index',
      ...info,
      buildTargets,
      platforms: buildTargets.filter((t) => support[t] !== 'unsupported'),
      driver,
      support,
      usage,
      files: filesOf(dir),
      exports,
      ...(emitted && selected
        ? { declaration: emitted.get(path.resolve(file)), ...prerequisites(file) }
        : {}),
    }
  })
  return { version, modules }
}

export function discover(data, query, target, full = false) {
  const terms = query?.toLowerCase().trim().split(/\s+/) ?? []
  const ranked = []
  for (const item of data.modules) {
    if (target && ['missing', 'unsupported'].includes(item.support[target])) continue
    const keys = [item.id, ...item.keywords, ...item.exports.map((e) => e.name)].map((k) => k.toLowerCase())
    const description = [item.summary, ...item.limits, item.verify].join(' ').toLowerCase()
    let score = 0
    for (const term of terms) {
      // Chinese task descriptions often have no spaces. Prefer a whole keyword,
      // then multiple matching words, then a single partial or contract match.
      const hits = keys.filter((k) => k.length >= 2 && /\p{Script=Han}/u.test(k) && term.includes(k))
      let weight = 0
      if (term === item.id) weight = 20
      else if (keys.includes(term)) weight = 14
      else if (keys.some((k) => k.includes(term))) weight = 10
      else if (hits.length) weight = Math.min(9, hits.length * 2 + Math.max(...hits.map((k) => k.length)))
      else if (description.includes(term)) weight = 1
      if (!weight) {
        score = -1
        break
      }
      score += weight
    }
    if (score < 0) continue
    const { id, summary, support } = item
    ranked.push({
      score,
      item: full ? item : { id, summary, support: target ? { [target]: support[target] } : support },
    })
  }
  return ranked.sort((a, b) => b.score - a.score).map((x) => x.item)
}

/** Module ids and exported names currently selected by a game's assets/tenon-api.ts. */
export function installed(cwd = process.cwd()) {
  const file = path.join(cwd, 'assets/tenon-api.ts')
  const result = { exists: false, modules: new Map(), bindings: new Map() }
  if (!stat(file)?.isFile()) return result
  result.exists = true
  const source = read(file)
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  for (const node of ast.statements) {
    if (!ts.isExportDeclaration(node) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier))
      continue
    const match = /^\.\/tenon\/([a-z][a-z0-9-]*)\/index$/.exec(node.moduleSpecifier.text)
    if (!match) continue
    const names = result.modules.get(match[1]) ?? []
    const bindings = result.bindings.get(match[1]) ?? []
    if (node.exportClause && ts.isNamedExports(node.exportClause))
      for (const item of node.exportClause.elements) {
        names.push(item.name.text)
        bindings.push({
          original: item.propertyName?.text ?? item.name.text,
          name: item.name.text,
          typeOnly: node.isTypeOnly || item.isTypeOnly,
        })
      }
    result.modules.set(match[1], names)
    result.bindings.set(match[1], bindings)
  }
  return result
}

export function find(id, data = catalog(), current = installed()) {
  const item = data.modules.find((entry) => entry.id === id)
  expect(
    item,
    'Unknown module "' + id + '". Available: ' + data.modules.map((entry) => entry.id).join(', '),
    'E_UNKNOWN_MODULE',
    'Run: tenon list --json',
  )
  const exported = current.modules.get(id) ?? []
  const bindings = current.bindings.get(id) ?? []
  const typeKinds = new Set(['type', 'interface'])
  const missing = []
  const corrections = []
  const chosen = new Map()
  for (const entry of item.exports) {
    const candidates = bindings.filter((b) => b.original === entry.name)
    const match = candidates.find((b) => !b.typeOnly || typeKinds.has(entry.kind))
    if (!match) missing.push(entry)
    if (!match && candidates.length) {
      const alias = candidates[0].name
      const value = entry.name + (alias === entry.name ? '' : ' as ' + alias)
      corrections.push({
        name: entry.name,
        alias,
        fix:
          'Replace the type-only export of ' +
          alias +
          ' with export { ' +
          value +
          " } from '" +
          item.import +
          "'",
      })
    }
    if (candidates.length) chosen.set(entry.name, match ?? candidates[0])
  }
  const used = new Set()
  const usage = item.usage.replace(/import \{ (.+?) \} from '\.\/tenon-api'/, (_, names) => {
    const specs = names.split(', ').map((spec) => {
      const name = spec.replace(/^type /, '')
      used.add(name)
      const alias = chosen.get(name)?.name
      return alias && alias !== name
        ? (spec.startsWith('type ') ? 'type ' : '') + alias + ' as ' + name
        : spec
    })
    return 'import { ' + specs.join(', ') + " } from './tenon-api'"
  })
  const taken = new Set([...current.modules.values()].flat())
  const additions = missing.filter(({ name }) => !chosen.has(name))
  const conflicts = additions.filter(({ name }) => taken.has(name)).map(({ name }) => name)
  const available = additions.filter(({ name }) => !taken.has(name))
  function exportLines(entries) {
    const lines = []
    for (const type of [false, true]) {
      const names = entries.filter((e) => typeKinds.has(e.kind) === type).map((e) => e.name)
      if (names.length)
        lines.push(
          (type ? 'export type' : 'export') + ' { ' + names.join(', ') + " } from '" + item.import + "'",
        )
    }
    return lines
  }
  return {
    ...item,
    usage,
    bindings,
    corrections,
    installedInGame: current.modules.has(id),
    exported,
    missing: missing.map(({ name }) => name),
    conflicts,
    paste: exportLines(available),
    examplePaste: exportLines(available.filter((e) => used.has(e.name))),
  }
}

export function renderModule(item, full = false) {
  const lines = [
    item.id + ' — ' + item.summary,
    ...Object.entries(item.support).map(
      ([target, mode]) => target + ': ' + mode + (item.notes[target] ? ' — ' + item.notes[target] : ''),
    ),
    'source: node_modules/@inchworld/tenon/modules/' + item.id + '/index.ts',
  ]
  if (item.limits.length) lines.push('limits:', ...item.limits.map((limit) => '  - ' + limit))
  if (item.dependencies?.length) lines.push('synced dependencies: ' + item.dependencies.join(', '))
  if (item.requiresCreatorTypes)
    lines.push('requires cc types: Creator declarations or @cocos/creator-types/engine')
  if (item.examples.length)
    lines.push('examples: ' + item.examples.map((file) => 'node_modules/@inchworld/tenon/' + file).join(', '))
  lines.push('verify: ' + item.verify)
  if (item.examplePaste.length)
    lines.push('minimal additions for the example (assets/tenon-api.ts):', ...item.examplePaste)
  lines.push('usage (assets/):', item.usage)
  lines.push('exports:')
  for (const entry of item.exports)
    lines.push(
      '  - ' +
        entry.name +
        ' [' +
        entry.kind +
        ']' +
        (entry.summary ? ' — ' + entry.summary : '') +
        (entry.signature &&
        (full ? !item.declaration.includes(entry.signature) : !['type', 'interface'].includes(entry.kind))
          ? '\n      ' + entry.signature.replaceAll('\n', '\n      ')
          : ''),
    )
  if (full && item.declaration) lines.push('module declaration:', item.declaration)
  else lines.push('Use tenon explain ' + item.id + ' --full for complete type declarations.')
  const { missing, conflicts, paste } = item
  if (item.installedInGame)
    lines.push(
      'game: exported = ' + (item.exported.join(', ') || 'none'),
      ...(missing.length ? ['not yet exported: ' + missing.join(', ')] : []),
    )
  else lines.push('game: not exported from assets/tenon-api.ts')
  for (const binding of item.bindings)
    if (binding.original !== binding.name) lines.push('alias: ' + binding.original + ' as ' + binding.name)
  for (const correction of item.corrections) lines.push('Fix: ' + correction.fix)
  if (conflicts.length) lines.push('name already in use, choose an alias: ' + conflicts.join(', '))
  if (paste.length && (full || !item.examplePaste.length))
    lines.push('paste into assets/tenon-api.ts:', ...paste.map((line) => '  ' + line))
  return lines.join('\n')
}

export function markdown(data = catalog()) {
  const lines = [
    '# Tenon ' + data.version + ' 模块目录',
    '',
    '本文件由 `node tools/catalog.mjs --markdown > docs/catalog.md` 生成，请勿手工编辑。',
    '模块契约写在各自 `modules/<id>/index.ts` 顶部。',
    '',
    '平台标注表示实际能力。portable 为通用实现，native 依赖平台 API，conditional 有额外条件或功能限制，preview 仅限预览，unsupported 不支持，missing 缺少驱动。实际可用性还需在运行时检查。',
    '',
    '| 模块 | 平台 | 摘要 | 限制 | 示例 | 验证 |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const item of data.modules)
    lines.push(
      '| [' +
        item.id +
        '](../modules/' +
        item.id +
        '/index.ts) | ' +
        Object.entries(item.support)
          .map(([t, mode]) => t + ' ' + mode + (item.notes[t] ? '（' + item.notes[t] + '）' : ''))
          .join('<br>') +
        ' | ' +
        item.summary +
        ' | ' +
        item.limits.join(' ') +
        ' | ' +
        (item.examples.map((file) => '[' + file.replace('examples/', '') + '](../' + file + ')').join(', ') ||
          '—') +
        ' | ' +
        item.verify +
        ' |',
    )
  return lines.join('\n') + '\n'
}

if (import.meta.main) {
  try {
    const data = catalog()
    if (process.argv.includes('--markdown')) process.stdout.write(markdown(data))
    else if (process.argv.includes('--check')) console.log('Catalog OK:', data.modules.length, 'modules')
    else console.log(JSON.stringify(data, null, 2))
  } catch (error) {
    console.error('Tenon: ' + error.message)
    console.error('Code: ' + (error.code ?? 'E_CATALOG'))
    console.error('Fix: ' + (error.fix ?? 'Check the module source and example files.'))
    process.exitCode = 1
  }
}
