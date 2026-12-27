// Usage: node tests/bench-project.mjs path/to/v1.2.1/web path/to/v1.3.0/web [count=25] [extraJsonCount=0] [core]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const cwd = process.cwd()
const core = process.argv[6] === 'core'
const roots = process.argv.slice(2, 4).map((p) => path.resolve(p))
assert.equal(roots.length, 2)
const iterations = Number(process.argv[4] ?? 25),
  extra = Number(process.argv[5] ?? 0)
assert(Number.isSafeInteger(iterations) && iterations > 0)
assert(Number.isSafeInteger(extra) && extra >= 0)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenon-compare-tools-'))
const rows = []
try {
  for (const [i, src] of roots.entries()) {
    const dir = root + '/' + i
    fs.mkdirSync(dir)
    const inputs = ['node_modules', 'package-lock.json', 'package.json']
    if (core) {
      fs.mkdirSync(dir + '/assets')
      fs.writeFileSync(dir + '/assets/tenon-api.ts', "export { createEvents } from './tenon/core/index'\n")
    } else inputs.push('assets', '.tenon/manifest.json')
    for (const part of inputs)
      fs.cpSync(src + '/' + part, dir + '/' + part, { recursive: true, filter: (p) => !p.endsWith('.bin') })
    for (let f = 0; f < extra; f++)
      fs.writeFileSync(dir + '/assets/f' + f + '.json', '{"a":"' + 'a'.repeat(256 * 1024 - 8) + '"}')
    const pkg = dir + '/node_modules/@inchworld/tenon'
    const { run } = await import(pathToFileURL(pkg + '/tools/sync.mjs'))
    if (core) {
      process.chdir(dir)
      run('web', true)
    }
    const call = () => {
      process.chdir(dir)
      const t = performance.now()
      const plan = run('web')
      return { dt: performance.now() - t, plan }
    }
    const row = {
      core,
      version: JSON.parse(fs.readFileSync(pkg + '/package.json', 'utf8')).version,
      extra,
      counts: {},
      times: [],
    }
    call()
    const saved = new Map()
    for (const op of ['readFileSync', 'lstatSync', 'readdirSync']) {
      const f = fs[op]
      saved.set(op, f)
      row.counts[op] = 0
      fs[op] = function (...args) {
        row.counts[op]++
        return f.apply(this, args)
      }
    }
    try {
      const { plan } = call()
      row.files = Object.keys(plan.files).length
      row.commit = plan.commit
    } finally {
      for (const [op, f] of saved) fs[op] = f
    }
    rows.push({ ...row, call })
  }
  for (let i = -5; i < iterations; i++)
    for (const row of i % 2 ? rows.slice().reverse() : rows) {
      const { dt, plan } = row.call()
      assert.equal(plan.commit, row.commit)
      assert.equal(Object.keys(plan.files).length, row.files)
      if (i >= 0) row.times.push(+dt.toFixed(3))
    }
  for (const row of rows) {
    const sorted = row.times.toSorted((a, b) => a - b)
    row.p50 = sorted[Math.ceil(iterations * 0.5) - 1]
    row.p95 = sorted[Math.ceil(iterations * 0.95) - 1]
  }
  console.log(JSON.stringify(rows, null, 2))
} finally {
  process.chdir(cwd)
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
