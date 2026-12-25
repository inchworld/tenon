#!/usr/bin/env node
import { run } from './sync.mjs'
import { checkOutput } from './audit.mjs'

try {
  const [verb, target, ...extra] = process.argv.slice(2)
  if (verb === 'build' && extra.length === 1) {
    const { build } = await import('./build.mjs')
    build(target, extra[0])
  } else if (verb === 'pack' && !extra.length) {
    const { pack } = await import('./pack.mjs')
    pack(target)
  } else {
    if (
      !['sync', 'check'].includes(verb) ||
      (extra.length && !(verb === 'check' && extra.length === 2 && extra[0] === '--out' && extra[1]))
    )
      throw Error(
        'Usage: tenon sync <target> | tenon check <target> [--out directory] | tenon build <target> <config> | tenon pack <target>',
      )
    const plan = run(target, verb === 'sync')
    if (extra.length) checkOutput(extra[1], plan)
    console.log(verb, target, plan.commit, Object.keys(plan.files).length, 'entries')
  }
} catch (error) {
  console.error('Tenon:', error.message)
  process.exitCode = 1
}
