#!/usr/bin/env node
import { run } from './sync.mjs'
import { checkOutput } from './audit.mjs'

const usage =
  'Usage: tenon sync <target> | check <target> [--out directory] | build <target> <config> | pack <target> | list [--target web|wechat|douyin] [--full] | search <query> [--target web|wechat|douyin] [--full] | explain <module> [--full] | doctor <target> | typecheck. All support --json. Append --preview to sync, check, build, pack or doctor.'

function emitError(error) {
  const result = { ok: false, code: error.code, message: error.message, fix: error.fix }
  if (error.checks)
    Object.assign(result, { target: error.target, preview: error.preview, checks: error.checks })
  if (error.output !== undefined) result.output = error.output
  if (error.diagnostics) result.diagnostics = error.diagnostics
  if (jsonMode) console.error(JSON.stringify(result))
  else {
    console.error('Tenon: ' + result.message)
    console.error('Code: ' + result.code)
    if (result.output) console.error(result.output)
    console.error('Fix: ' + result.fix)
    if (result.checks) printChecks(result.checks, console.error)
  }
  process.exitCode = 1
}

function printChecks(checks, log) {
  for (const check of checks) {
    log(check.status.toUpperCase().padEnd(4) + ' ' + check.name + ' — ' + check.detail)
    if (check.fix) log('  ' + (check.code ? check.code + ' ' : '') + 'Fix: ' + check.fix)
  }
}

const args = process.argv.slice(2)
const jsonMode = args.includes('--json')
const preview = args.includes('--preview')
const full = args.includes('--full')
const [verb, ...rest] = args.filter((value) => !['--json', '--preview', '--full'].includes(value))

function commandError(message) {
  const error = Error(message)
  error.code = 'E_USAGE'
  error.fix = usage
  return error
}

try {
  if (
    (full && !['list', 'search', 'explain'].includes(verb)) ||
    (preview && !['sync', 'check', 'doctor', 'build', 'pack'].includes(verb))
  )
    throw commandError(usage)
  if (verb === '--help' || verb === 'help') console.log(jsonMode ? JSON.stringify({ usage }) : usage)
  else if (verb === 'list' || verb === 'search') {
    const { catalog, discover } = await import('./catalog.mjs')
    const index = rest.indexOf('--target')
    const target = index === -1 ? undefined : rest.splice(index, 2)[1]
    const query = verb === 'search' ? rest.join(' ').trim() : undefined
    if (
      (index !== -1 && !target) ||
      rest.some((arg) => arg.startsWith('--')) ||
      (verb === 'search' ? !query : rest.length)
    )
      throw commandError(usage)
    if (target && !['web', 'wechat', 'douyin'].includes(target))
      throw commandError('Expected web, wechat or douyin')
    const data = catalog({ brief: !full })
    const modules = discover(data, query, target, full)
    const unavailable =
      query && target && !modules.length
        ? discover(data, query).map((item) => ({
            id: item.id,
            support: item.support[target],
            reason: data.modules.find((m) => m.id === item.id).notes[target] ?? 'Driver missing',
          }))
        : []
    if (jsonMode)
      console.log(
        JSON.stringify({
          version: data.version,
          target: target ?? null,
          query,
          modules,
          ...(unavailable.length ? { unavailable } : {}),
        }),
      )
    else if (unavailable.length)
      for (const item of unavailable) console.log(item.id, target, item.support, item.reason)
    else if (!modules.length) console.log('No matches. Try a shorter keyword or tenon list.')
    else if (full) {
      const { find, installed, renderModule } = await import('./catalog.mjs')
      const current = installed()
      for (const item of modules) console.log(renderModule(find(item.id, data, current), true))
    } else
      for (const item of modules)
        console.log(
          item.id.padEnd(14) +
            ' ' +
            Object.entries(item.support)
              .map(([t, mode]) => t + '=' + mode)
              .join(' ')
              .padEnd(47) +
            ' ' +
            item.summary,
        )
  } else if (verb === 'explain' && rest.length === 1) {
    const { catalog, find, renderModule } = await import('./catalog.mjs')
    const item = find(rest[0], catalog({ detail: rest[0] }))
    if (!full) delete item.declaration
    console.log(jsonMode ? JSON.stringify(item) : renderModule(item, full))
  } else if (verb === 'doctor' && rest.length === 1) {
    const { doctor } = await import('./doctor.mjs')
    const result = await doctor(rest[0], preview)
    if (!result.ok) emitError(result)
    else if (jsonMode) console.log(JSON.stringify(result, null, 2))
    else printChecks(result.checks, console.log)
  } else if (verb === 'typecheck' && !rest.length) {
    const { typecheck } = await import('./doctor.mjs')
    const result = await typecheck()
    if (!result.ok) emitError(result)
    else if (jsonMode) console.log(JSON.stringify(result, null, 2))
    else console.log('Typecheck OK' + (result.typescript ? ' (typescript@' + result.typescript + ')' : ''))
  } else if (verb === 'build' && rest.length === 2) {
    const { build } = await import('./build.mjs')
    build(rest[0], rest[1], preview, jsonMode)
    if (jsonMode)
      console.log(JSON.stringify({ ok: true, verb, target: rest[0], preview, out: 'build/' + rest[0] }))
  } else if (verb === 'pack' && rest.length === 1) {
    const { pack } = await import('./pack.mjs')
    const file = pack(rest[0], preview, jsonMode)
    if (jsonMode) console.log(JSON.stringify({ ok: true, verb, target: rest[0], preview, file }))
  } else if (verb === 'sync' || verb === 'check') {
    if (rest.length !== 1 && !(verb === 'check' && rest.length === 3 && rest[1] === '--out'))
      throw commandError(usage)
    const target = rest[0]
    const plan = run(target, verb === 'sync', preview)
    if (rest.length === 3) checkOutput(rest[2], plan, jsonMode)
    const entries = Object.keys(plan.files).length
    if (jsonMode)
      console.log(JSON.stringify({ ok: true, verb, target, preview, commit: plan.commit, entries }))
    else console.log(verb, target, preview ? 'preview' : 'release', plan.commit, entries, 'entries')
  } else throw commandError(usage)
} catch (error) {
  const fixes = {
    build: 'Check CREATOR, the exported config and .tenon/creator.log, then build in a fresh checkout.',
    pack: 'Verify with tenon check <target> --out build/<target> and inspect the releases directory.',
    check: 'Check the reported path and run tenon doctor <target>. Rebuild if output verification failed.',
    sync: 'Check the reported path and permissions, then run tenon doctor <target>.',
    doctor: 'Check the reported project file and retry from the game root.',
    typecheck: 'Check the game tsconfig and installed dependencies, then run tenon typecheck.',
    catalog: 'Restore the installed package and retry tenon list.',
  }
  const operation = Object.hasOwn(fixes, verb) ? verb : 'catalog'
  emitError({
    code: error.code ?? 'E_' + operation.toUpperCase(),
    message: error.message,
    fix: error.fix ?? fixes[operation],
  })
}
