import path from 'node:path'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { run } from './sync.mjs'
import { expect, json, stat, inventory, compare, digest } from './files.mjs'
import { record, platforms, installExtras } from './audit.mjs'
export function build(target, config, preview = false, quiet = false) {
  const editor = process.env.CREATOR
  expect(editor && config, 'Set CREATOR and provide target and exported build config path')
  const opts = json(config)
  const out = 'build/' + target
  expect(
    (opts.platform === platforms[target] || (target === 'web' && opts.platform === 'web-mobile')) &&
      opts.outputName === target &&
      opts.buildPath === 'project://build' &&
      opts.sourceMaps === true &&
      opts.debug === false &&
      opts.packages?.[opts.platform],
    config +
      ': expected ' +
      platforms[target] +
      ' production config with sourceMaps and outputName ' +
      target,
  )
  for (const dir of ['build', 'temp/builder/log', 'build-templates']) {
    expect(
      !stat(dir) || !fs.readdirSync(dir).length,
      'Use a fresh isolated checkout without previous builds or custom templates: ' + dir,
    )
  }
  for (const key of [...Object.values(platforms), 'web-mobile'])
    expect(key === opts.platform || !opts.packages[key], config + ': remove other platform ' + key)
  const plan = run(target, true, preview)
  const before = inventory('assets')
  const configHash = digest(config)
  const log = fs.openSync('.tenon/creator.log', 'w')
  if (!quiet) console.log('Building', target, process.cwd())
  const status = spawnSync(
    editor,
    ['--project', process.cwd(), '--build', 'configPath=' + path.resolve(config)],
    { windowsHide: true, stdio: ['ignore', log, log] },
  )
  fs.closeSync(log)
  expect(
    status.status === 36,
    'Creator failed: ' + (status.error ?? status.status) + '; see .tenon/creator.log',
  )
  run(target, false, preview)
  const after = inventory('assets')
  // Creator may create metadata for new game files on first import.
  for (const key of Object.keys(after)) if (key.endsWith('.meta') && !before[key]) delete after[key]
  compare(before, after, 'assets')
  expect(configHash === digest(config), config + ': changed during build')
  installExtras(out, plan)
  record(out, plan, config)
}
if (import.meta.main) build(...process.argv.slice(2))
