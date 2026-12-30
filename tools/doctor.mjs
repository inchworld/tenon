import path from 'node:path'
import { createRequire } from 'node:module'
import { api, graph } from './graph.mjs'
import { catalog, installed } from './catalog.mjs'
import { inspectAssets, plannedDigests, readManifest } from './sync.mjs'
import { pkg, source, stat, walk, expect, fail } from './files.mjs'

const targets = ['web', 'wechat', 'douyin']
const has = (file) => !!stat(file)?.isFile()
const creatorFix =
  'Generate Creator 3.8.8 declarations by opening the game in Creator, or run npm install -D @cocos/creator-types@3.8.8 and include "@cocos/creator-types/engine" in compilerOptions.types.'
const configFix = 'Check extends, include, exclude and files in the game tsconfig. Include assets/**/*.ts.'
const local = (file) => path.relative(process.cwd(), file).replaceAll('\\', '/')

function project() {
  const config = ['tsconfig.json', 'tsconfig.base.json'].find(has)
  expect(config, 'Missing tsconfig.json in this game.', 'E_MISSING_TSCONFIG', configFix)
  const root = ['.', pkg].find((dir) => has(dir + '/node_modules/typescript/lib/typescript.js'))
  expect(root, 'TypeScript is not installed.', 'E_MISSING_TYPESCRIPT', 'npm install -D typescript@5.9.3')
  const ts = createRequire(import.meta.url)(path.resolve(root, 'node_modules/typescript/lib/typescript.js'))
  const format = (diagnostics) =>
    ts
      .formatDiagnostics(diagnostics, {
        ...ts.sys,
        getCanonicalFileName: (name) => name,
        getNewLine: () => '\n',
      })
      .trim()
  const fatal = []
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.resolve(config),
    { noEmit: true },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => fatal.push(d),
    },
  )
  const errors = [...fatal, ...(parsed?.errors ?? [])]
  if (errors.length) {
    const message = format(errors)
    if (/tsconfig\.cocos\.json/i.test(message))
      fail(
        message,
        'E_MISSING_CREATOR_CONFIG',
        'Open the game in Creator 3.8.8 to generate temp/tsconfig.cocos.json, then rerun tenon doctor.',
      )
    fail(
      message,
      errors.every((d) => d.code === 18003 || d.code === 18002) ? 'E_TYPE_COVERAGE' : 'E_TSCONFIG',
      configFix,
    )
  }
  const { options, fileNames, projectReferences } = parsed
  expect(
    !options.noCheck,
    config + ' enables noCheck.',
    'E_TYPE_COVERAGE',
    'Disable compilerOptions.noCheck for the game type check.',
  )
  const program = ts.createProgram({ rootNames: fileNames, options, projectReferences })
  const missing = []
  walk(
    'assets',
    (file, rel, folder) => {
      if (folder || !/\.[cm]?tsx?$/i.test(file) || /\.d\.[cm]?ts$/i.test(file)) return
      const input = program.getSourceFile(path.resolve(file))
      if (
        !input ||
        /^\s*\/\/\s*@ts-nocheck\b/m.test(
          input.text.slice(0, input.statements[0]?.getStart(input) ?? input.text.length),
        )
      )
        missing.push(file)
    },
    (rel) => rel === 'tenon',
  )
  if (missing.length)
    fail(
      config + ' skips ' + missing.length + ' game script(s): ' + missing.slice(0, 8).join(', '),
      'E_TYPE_COVERAGE',
      configFix + ' Remove unintended @ts-nocheck directives.',
    )
  const checker = program.getTypeChecker()
  const sources = program
    .getSourceFiles()
    .filter((file) => !file.isDeclarationFile && local(file.fileName).startsWith('assets/'))
  const creatorErrors = program
    .getOptionsDiagnostics()
    .filter((d) => d.code === 2688 && /@cocos\/creator-types|temp[\\/]declarations[\\/]cc/.test(format([d])))
  if (creatorErrors.length) fail(format(creatorErrors), 'E_MISSING_CREATOR_TYPES', creatorFix)
  let needsCreator = false
  for (const file of sources) {
    for (const spec of file.imports ?? []) {
      if (spec.text !== 'cc' && !spec.text.startsWith('cc/')) continue
      needsCreator = true
      if (!checker.getSymbolAtLocation(spec))
        fail(
          local(file.fileName) + ' requires unresolved module "' + spec.text + '".',
          'E_MISSING_CREATOR_TYPES',
          creatorFix,
        )
    }
  }
  return { ts, program, format, config, count: sources.length, needsCreator }
}

export function typecheck() {
  if (!has(api))
    fail(
      'Missing ' + api + '.',
      'E_MISSING_ENTRY',
      'Create assets/tenon-api.ts with named exports, then sync.',
    )
  const { ts, program, format, config, count } = project()
  const errors = ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error)
  if (errors.length) {
    const fixes = []
    if (errors.some((d) => d.code === 2550 && d.file && local(d.file.fileName).startsWith('assets/tenon/')))
      fixes.push(
        'Tenon uses newer standard library APIs. In ' +
          config +
          ', include ES2020 in compilerOptions.lib, preserving other libraries (e.g. ["ES2020", "DOM", "DOM.Iterable"]). Check runtime support separately.',
      )
    if (errors.some((d) => d.file?.isDeclarationFile && /\/(cc|jsb)\.d\.ts$/i.test(local(d.file.fileName))))
      fixes.push(
        'Check Creator declaration versions. If you trust the declarations, compilerOptions.skipLibCheck in ' +
          config +
          ' can skip checking all .d.ts files while still checking game scripts.',
      )
    fixes.push('Fix the reported TypeScript errors, then run: tenon typecheck')
    return {
      ok: false,
      code: 'E_TYPECHECK',
      message: 'TypeScript reported errors.',
      output: format(errors),
      fix: fixes.join(' '),
      diagnostics: errors.map((d) => {
        const pos =
          d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : undefined
        return {
          code: 'TS' + d.code,
          message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
          ...(pos ? { file: local(d.file.fileName), line: pos.line + 1, column: pos.character + 1 } : {}),
        }
      }),
    }
  }
  return { ok: true, config, typescript: ts.version, checkedScripts: count }
}

/** Inspect install, entry, sync and tooling without changing any files. */
export async function doctor(target, preview = false) {
  expect(
    targets.includes(target),
    'Expected web, wechat or douyin',
    'E_TARGET',
    'Run: tenon doctor web|wechat|douyin',
  )
  const checks = []
  const add = (name, status, detail, fix, code) =>
    checks.push({ name, status, detail, ...(code ? { code } : {}), ...(fix ? { fix } : {}) })
  const report = (name, error) =>
    add(
      name,
      'fail',
      error.message,
      error.fix ?? 'Check the reported file and retry tenon doctor.',
      error.code ?? 'E_DOCTOR',
    )
  const hasAssets = !!stat('assets')?.isDirectory()
  if (!hasAssets)
    add(
      'assets',
      'fail',
      'Missing assets directory.',
      'Run this command from the Creator project root.',
      'E_MISSING_ENTRY',
    )
  if (!has(api))
    add(
      'entry',
      'fail',
      'Missing ' + api + '.',
      'Create assets/tenon-api.ts with named exports from ./tenon/<id>/index.',
      'E_MISSING_ENTRY',
    )
  else {
    const current = installed()
    const data = catalog({ brief: true })
    add(
      'entry',
      'ok',
      api +
        ': ' +
        (current.modules.size
          ? [...current.modules].map(([id, names]) => id + '(' + names.length + ')').join(', ')
          : 'no named exports'),
    )
    for (const id of current.modules.keys()) {
      const item = data.modules.find((entry) => entry.id === id)
      if (!item)
        add(
          'entry:' + id,
          'fail',
          'Unknown module ' + id + '.',
          'Remove it from tenon-api.ts or pick a module from tenon list.',
          'E_UNKNOWN_MODULE',
        )
      else if (!item.buildTargets.includes(target))
        add(
          'entry:' + id,
          'fail',
          id + ' is not available on ' + target + '.',
          'Remove ' + id + ' from tenon-api.ts or use a supported target.',
          'E_MISSING_DRIVER',
        )
      else if (item.support[target] === 'unsupported' || (item.support[target] === 'preview' && !preview))
        add(
          'support:' + id,
          'warn',
          id + ' on ' + target + ': ' + item.notes[target],
          'Guard platform-specific calls or provide a fallback. See tenon explain ' + id + '.',
        )
    }
  }
  let commit
  try {
    commit = source()
    add('lock', 'ok', 'Pinned @inchworld/tenon at ' + commit.slice(0, 12) + '.')
  } catch (error) {
    report('lock', error)
  }
  if (hasAssets && has(api)) {
    let plan
    try {
      plan = graph(target, preview)
      add('graph', 'ok', 'Entry selects ' + plan.files.size + ' files; imports and exports are valid.')
    } catch (error) {
      report('graph', error)
    }
    if (plan) {
      try {
        inspectAssets(plan)
        add('imports', 'ok', 'Game imports match the public entry.')
      } catch (error) {
        report('imports', error)
      }
      try {
        const saved = readManifest()
        const fix = 'Run: tenon sync ' + target + (preview ? ' --preview' : '')
        if (!saved) add('sync', 'fail', 'No sync manifest yet.', fix, 'E_MANIFEST')
        else {
          const planned = plannedDigests(plan)
          let mismatch
          if (commit && saved.commit !== commit) mismatch = 'commit changed'
          else if (saved.target !== target) mismatch = 'target changed'
          else if (!!saved.preview !== !!preview) mismatch = 'preview mode changed'
          else if (saved.entry !== plan.digests.get(api)) mismatch = 'tenon-api.ts changed'
          else {
            for (const key of new Set([...Object.keys(saved.files), ...Object.keys(planned)]))
              if (saved.files[key] !== planned[key]) {
                mismatch = key + ' is out of date'
                break
              }
          }
          if (mismatch)
            add('sync', 'fail', 'Manifest is stale: ' + mismatch + '.', fix + ' then check.', 'E_MANIFEST')
          else if (!commit) add('sync', 'warn', 'Cannot verify the manifest commit until the lock is valid.')
          else add('sync', 'ok', 'Manifest matches the current entry, commit and target.')
        }
      } catch (error) {
        report('sync', error)
      }
    }
  }
  if (hasAssets && has(api)) {
    try {
      const { ts, config, count, needsCreator } = project()
      add('typescript', 'ok', 'typescript@' + ts.version)
      add(
        'tsconfig',
        'ok',
        config + ' covers ' + count + ' scripts in assets (including imported Tenon files).',
      )
      add('creator-types', 'ok', needsCreator ? 'Engine imports resolved.' : 'No engine imports required.')
    } catch (error) {
      report(
        error.code === 'E_MISSING_CREATOR_TYPES'
          ? 'creator-types'
          : error.code === 'E_MISSING_TYPESCRIPT'
            ? 'typescript'
            : 'tsconfig',
        error,
      )
    }
  }
  const failure = checks.find((check) => check.status === 'fail')
  return {
    ok: !failure,
    ...(failure ? { code: failure.code, message: failure.detail, fix: failure.fix } : {}),
    target,
    preview,
    checks,
  }
}
