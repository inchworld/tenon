import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, clock, deferred } from './runtime.mjs'
const tick = () => new Promise((resolve) => setImmediate(resolve))

test('ads | diagnostic covers show-first retry, error, timeout and late close exactly once', async () => {
  let now = 100,
    close,
    fail,
    attempts = 0
  const trace = [],
    timer = clock()
  const driver = {
    supported: () => true,
    create: () => ({
      async load() {
        now += 7
      },
      async show() {
        now += 3
        if (++attempts === 1) throw Error('cold')
      },
      onClose(fn) {
        close = fn
      },
      onError(fn) {
        fail = fn
      },
    }),
    reset() {},
  }
  const ads = runtime()('ads').createAds(
    { revive: 'unit' },
    {
      driver,
      showFirst: true,
      clock: timer,
      now: () => now,
      diagnostic(e) {
        trace.push(e)
        if (e.status === 'completed') throw Error('no reporter')
        return Promise.reject(Error('offline'))
      },
    },
  )
  const result = ads.showRewarded('revive')
  assert.equal((await ads.showRewarded('revive')).status, 'busy')
  await tick()
  now += 20
  close({ isEnded: true })
  const first = await result
  assert.deepEqual(trace[1], { ...first, loadMs: 7, showMs: 26, totalMs: 33 })
  assert.equal(first.status, 'completed')
  const timed = ads.showRewarded('revive')
  const late = close
  timer.run()
  assert.equal((await timed).status, 'timeout')
  late({ isEnded: true })
  const noFill = ads.showRewarded('revive')
  fail({ errCode: 1004 })
  assert.equal((await noFill).status, 'unavailable')
  assert.equal(trace[3].code, '1004')
  ads.dispose()
  assert.equal((await ads.showRewarded('revive')).status, 'disposed')
  assert.deepEqual(
    trace.map((v) => v.status),
    ['busy', 'completed', 'timeout', 'unavailable', 'disposed'],
  )
  assert.equal(new Set(trace.map((v) => v.requestId)).size, 5)
  assert.equal(timer.tasks.size, 0)
})
test('ads | malformed clocks and observers cannot grant or block the next call', async () => {
  const events = []
  const { createAds } = runtime()('ads')
  const ads = createAds(
    { mode: 'disabled', units: { x: '' } },
    {
      now() {
        throw Error()
      },
      diagnostic(e) {
        events.push(e)
        e.status = 'completed'
      },
    },
  )
  assert.equal((await ads.showRewarded('x')).status, 'unavailable')
  assert.equal((await ads.showRewarded('x')).status, 'unavailable')
  assert.deepEqual(
    events.map((e) => e.totalMs),
    [0, 0],
  )
})
test('config | one refresh, validated cache, rollback protection, immutable snapshot, defaults on expiry', async () => {
  const { createConfigSource } = runtime()('experiments')
  let now = 1,
    writes = 0,
    calls = 0,
    remote = { version: 2, data: { n: 2 }, expiresAt: 10 }
  const source = createConfigSource({
    defaults: { n: 0 },
    valid: (x) => Number.isInteger(x?.n),
    now: () => now,
    cache: {
      read() {
        return { version: 1, expiresAt: 5, data: { n: 1 } }
      },
      write(row) {
        writes++
        row.data.n = 999
        throw Error('quota')
      },
    },
    async fetch() {
      calls++
      return remote
    },
  })
  const one = source.refresh()
  assert.equal(one, source.refresh())
  const snapshot = await one
  assert.equal(calls, 1)
  assert.equal(snapshot.source, 'remote')
  assert.equal(snapshot.data.n, 2)
  assert(Object.isFrozen(snapshot.data))
  remote.data.n = 3
  assert.equal((await source.refresh()).data.n, 2)
  remote = { ...remote, version: 1 }
  assert.equal((await source.refresh()).source, 'cache')
  remote = { ...remote, version: 3, data: { n: 'NaN' } }
  assert.equal((await source.refresh()).source, 'cache')
  assert.equal(writes, 1)
  now = 10
  assert.deepEqual(await source.refresh(), { source: 'default', version: 0, data: { n: 0 } })
})
test('config | timeout ignores late response and retains unexpired persisted data', async () => {
  const timer = clock(),
    late = deferred()
  let writes = 0
  const source = runtime()('experiments').createConfigSource({
    defaults: 1,
    valid: Number.isInteger,
    now: () => 1,
    clock: timer,
    cache: { read: () => ({ version: 1, expiresAt: 10, data: 2 }), write: () => writes++ },
    fetch: () => late.promise,
  })
  const result = source.refresh()
  await tick()
  timer.run()
  assert.deepEqual(await result, { source: 'cache', version: 1, data: 2 })
  late.resolve({ version: 2, expiresAt: 20, data: 3 })
  await tick()
  assert.equal(writes, 0)
  assert.equal((await source.refresh()).source, 'remote')
  assert.equal(writes, 1)
  assert.equal(timer.tasks.size, 0)
})
test('experiment | reproducible weighted selection across targets with zero-weight and invalid inputs', () => {
  const arms = [
    { name: 'a', weight: 1 },
    { name: 'off', weight: 0 },
    { name: 'b', weight: 3 },
  ]
  const choose = runtime()('experiments').experimentGroup
  const assign = (fn) => Array.from({ length: 1000 }, (_, i) => fn('layout-v1', String(i), arms))
  const ids = assign(choose)
  for (const target of ['wechat', 'douyin'])
    assert.deepEqual(assign(runtime(target)('experiments').experimentGroup), ids)
  assert(!ids.includes('off'))
  const count = ids.filter((i) => i === 'a').length
  assert(count > 200 && count < 300)
  assert.throws(() => choose('x', 'a', [arms[0], arms[0]]), /Invalid/)
  assert.throws(() => choose('x', 'a', [arms[1]]), /Invalid/)
  assert.throws(() => choose('x', '', arms), /Missing/)
})
