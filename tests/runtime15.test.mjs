import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, clock, deferred } from './runtime.mjs'
const tick = () => new Promise((resolve) => setImmediate(resolve))

test('assets | wedged attempt releases a shared slot, old data never wins', async () => {
  const timer = clock(),
    late = deferred(),
    retry = deferred()
  let calls = 0,
    refs = 0
  const assets = runtime()('asset').createAssets(() => (++calls === 1 ? late.promise : retry.promise), {
    clock: timer,
    retries: 1,
  })
  const a = assets.acquire('cue', Object),
    b = assets.acquire('cue', Object)
  timer.run()
  await tick()
  assert.equal(calls, 2)
  late.resolve({ addRef: assert.fail })
  await tick()
  const c = assets.acquire('cue', Object)
  const value = {
    addRef() {
      refs++
    },
    decRef() {
      refs--
    },
  }
  retry.resolve(value)
  for (const lease of await Promise.all([a, b, c])) assert.equal(lease.value, value)
  assert.equal(calls, 2)
  assert.equal(refs, 3)
  assets.dispose()
  assert.equal(refs, 0)
  assert.equal(timer.tasks.size, 0)
})
test('assets | abandoned bundle cannot erase its replacement or issue a late asset request', async () => {
  const timer = clock(),
    callbacks = []
  const use = runtime('web', {
    cc: {
      assetManager: {
        getBundle() {},
        loadBundle(name, done) {
          callbacks.push(done)
        },
      },
    },
  })
  const assets = use('asset').createAssets(undefined, { clock: timer })
  const first = assets.acquire('a', Object, 'remote')
  timer.run()
  await assert.rejects(first, /timeout/)
  const second = assets.acquire('a', Object, 'remote')
  callbacks[0](null, { load: assert.fail })
  await tick()
  const third = assets.acquire('b', Object, 'remote')
  assert.equal(callbacks.length, 2)
  callbacks[1](null, {
    load(path, type, done) {
      done(null, { addRef() {}, decRef() {} })
    },
  })
  await Promise.all([second, third])
  assets.dispose()
})
test('assets | batch deadline includes failures, hung and queued items; no late restarts', async () => {
  const c = clock(),
    pending = deferred(),
    seen = []
  const done = runtime()('asset').preload(
    [1, 2, 3, 4],
    async (i) => {
      seen.push(i)
      if (i === 2) throw Error()
      if (i === 3) await pending.promise
    },
    1,
    () => false,
    { deadlineMs: 10, clock: c },
  )
  await tick()
  c.run()
  assert.deepEqual(await done, [2, 3, 4])
  pending.resolve()
  await tick()
  assert.deepEqual(seen, [1, 2, 3])
  assert.equal(c.tasks.size, 0)
})
test('warmup | batch expires even when the next frame never arrives', async () => {
  const c = clock()
  let off = 0
  const job = runtime()('warmup').warmup(
    [
      { key: 'a', run() {} },
      { key: 'b', run: assert.fail },
    ],
    { clock: c, nextFrame: () => () => off++, deadlineMs: 50, perFrame: 1 },
  )
  await tick()
  c.run()
  assert.deepEqual(
    (await job.done).map((r) => r.status),
    ['ready', 'timeout'],
  )
  assert.equal(off, 1)
})
test('quality | warning extends cooldown independently of target frame rate', () => {
  let time = 0
  const events = [],
    q = runtime()('quality').createQuality({
      initial: 'high',
      pressureCooldownMs: 100,
      now: () => time,
      onChange: (t, b, c) => events.push([t, c]),
    })
  const fast = () => q.sample({ count: 60, fps: 30, p95: 34 }, 30)
  q.pressure()
  time = 90
  q.pressure()
  time = 110
  for (let i = 0; i < 12; i++) fast()
  assert.equal(q.tier, 'low')
  time = 190
  for (let i = 0; i < 5; i++) fast()
  q.sample({ count: 60, fps: 12, p95: 100 })
  q.resetWindow()
  for (let i = 0; i < 2; i++) q.sample({ count: 60, fps: 12, p95: 100 })
  assert.deepEqual(events, [
    ['low', 'pressure'],
    ['medium', 'recovered'],
    ['low', 'slow'],
  ])
  q.dispose()
})
test('scheduler | actual elapsed time, priority, starvation bound, yield, cancel and disposal', () => {
  let ms = 0
  const log = [],
    jobs = runtime()('scheduler').createScheduler({ now: () => ms, onError: () => log.push('failed') })
  jobs.schedule({ group: 'gone', run: assert.fail })
  jobs.schedule({
    maxWaitMs: 20,
    run: () => {
      log.push('idle')
    },
  })
  jobs.schedule({
    priority: 5,
    run: (left) => {
      log.push(left)
      ms += 9
      return false
    },
  })
  jobs.schedule({
    group: 'bad',
    priority: 3,
    run() {
      throw Error()
    },
  })
  jobs.cancel('gone')
  assert.equal(jobs.runFrame(5), 1)
  ms = 21
  jobs.runFrame(0, 4)
  assert.equal(jobs.runFrame(0), 1)
  jobs.runFrame(15)
  assert.deepEqual(log, [5, 'idle', 15, 'failed'])
  assert.equal(jobs.count, 1)
  jobs.dispose()
  assert.equal(jobs.runFrame(100), 0)
})
test('virtual-list | bounds, fixed grid, refresh, old asynchronous bindings and teardown', () => {
  let made = 0,
    destroyed = 0
  const v = runtime()('virtual-list').createVirtualList({
    rowHeight: 10,
    columns: 2,
    create: () => ({ id: made++ }),
    bind: ({ item, index }) => (item.i = index),
    recycle: (item) => (item.i = -1),
    destroy: () => destroyed++,
  })
  v.update(501, 5, 20)
  assert.equal(v.count, 6)
  assert.equal(v.visibleRatio(0), 0.5)
  const old = v.at(0)
  v.update(501, v.offsetFor(500), 20)
  assert(!old.valid())
  assert(v.at(500).valid())
  assert.equal(v.count, 3)
  const current = v.at(500)
  v.update(501, 9999, 20, true)
  assert(!current.valid())
  v.update(501, 0, 21)
  assert(!old.valid())
  assert.equal(made, 6)
  v.update(0, 0, 30)
  v.trim()
  v.dispose()
  assert.equal(destroyed, 6)
})
test('diagnostics | redact context, bound local history, deduplicate and throttle external calls', () => {
  let now = 0
  const reports = []
  const d = runtime()('diagnostics').createDiagnostics({
    capacity: 2,
    now: () => now,
    maxReports: 1,
    intervalMs: 10,
    context: () => ({ page: 'Home', version: 'https://secret', account: 1 }),
    report: (e) => reports.push(e),
  })
  assert(!d.record('x', 'user@domain'))
  d.record('x', 'load')
  d.record('x', 'load')
  assert.equal(d.read()[0].count, 2)
  d.record('x', 'save')
  assert.equal(reports.length, 1)
  assert(!JSON.stringify(reports).includes('secret'))
  assert(!('account' in reports[0]))
  now = 11
  d.record('x', 'next')
  assert.equal(reports.length, 2)
  assert.equal(d.read().length, 2)
})
test('startup | monotonic scene milestones reject duplicate marks and label interrupted runs', () => {
  let now = 100
  const s = runtime()('timing').createStartup(() => now, 50)
  assert(s.mark('first'))
  now += 9
  assert(!s.mark('first'))
  s.interrupt()
  s.mark('interactive')
  assert.deepEqual(s.read(), {
    interrupted: true,
    marks: [
      { name: 'first', ms: 50 },
      { name: 'interactive', ms: 59 },
    ],
  })
})
const panel = (name, events) => ({
  show() {
    events.push(name)
    return () => events.push('hide ' + name)
  },
  dispose: () => events.push('dispose ' + name),
})
test('ui | timed out load advances group and disposes a late panel exactly once', async () => {
  const c = clock(),
    late = deferred(),
    events = []
  const ui = runtime()('ui').createUI({
    clock: c,
    timeoutMs: 80,
    onFailure: (key, reason) => events.push(reason),
  })
  const first = ui.open({ key: 'first', group: 'a', load: () => late.promise })
  const next = ui.open({ key: 'next', group: 'a', load: async () => panel('next', events) })
  assert.equal(ui.state('first'), 'loading')
  c.run()
  await assert.rejects(first, /timeout/)
  await next
  late.resolve(panel('late', events))
  await tick()
  assert.deepEqual(events, ['timeout', 'next', 'dispose late'])
  assert.equal(c.tasks.size, 0)
  ui.dispose()
})
test('ui | overlapping tags wait through animated exit; forced close protects same-key replacement', async () => {
  const events = [],
    gate = deferred(),
    ui = runtime()('ui').createUI()
  const open = (key, tags, policy) =>
    ui.open({ key, group: key, tags, policy, load: async () => panel(key, events) })
  await open('one', ['music', 'board'])
  const next = open('two', ['board', 'other'])
  assert.equal(ui.state('two'), 'queued')
  const leaving = ui.closeAsync('one', () => gate.promise)
  await tick()
  assert.equal(ui.state('one'), 'closing')
  assert.equal(await open('three', ['music'], 'exclusive'), false)
  gate.resolve()
  await leaving
  await next
  assert.deepEqual(events, ['one', 'hide one', 'dispose one', 'two'])
  const later = ui.closeAsync('two', async () => {})
  ui.closeGroup('two')
  await open('two', ['board'])
  await later
  assert.equal(ui.state('two'), 'visible')
  ui.dispose()
})
test('config | classify all fallbacks without changing selection shape; retry only transient errors', async () => {
  const { createConfigSource } = runtime()('experiments'),
    c = clock(),
    results = []
  let action,
    requests = 0
  const row = { version: 2, expiresAt: 99, data: 2 }
  const source = createConfigSource({
    now: () => 10,
    clock: c,
    defaults: 0,
    valid: Number.isInteger,
    cache: { read: () => row, write() {} },
    fetch: async () => {
      requests++
      return action()
    },
    onDecision: (event) => results.push(event.reason),
  })
  for (const run of [
    () => new Promise(() => {}),
    () => {
      throw Error()
    },
    () => ({}),
    () => ({ ...row, expiresAt: 4 }),
    () => ({ ...row, version: 1 }),
    () => ({ ...row, data: 3 }),
  ]) {
    action = run
    const p = source.refresh()
    await tick()
    c.run()
    assert.deepEqual(await p, { source: 'cache', version: 2, data: 2 })
  }
  assert.deepEqual(results, ['timeout', 'fetch', 'invalid', 'expired', 'rollback', 'conflict'])
  let calls = 0
  const retry = createConfigSource({
    defaults: 0,
    valid: Number.isInteger,
    now: () => 10,
    clock: c,
    retryDelaysMs: [20],
    fetch: async () => {
      if (++calls === 1) throw Error()
      return row
    },
  })
  const task = retry.refresh()
  assert.equal(task, retry.refresh())
  await tick()
  c.run()
  assert.equal((await task).data, 2)
  assert.equal(calls, 2)
  assert.equal(c.tasks.size, 0)
})
test('experiment | apply only at round boundaries, count actual exposure once and respect emergency off', () => {
  const log = [],
    e = runtime()('experiments').createExperiment({
      key: 'x',
      subject: '42',
      control: 'base',
      onExposure: (r) => log.push(r),
    })
  const groups = [{ name: 'new', weight: 1 }]
  e.stage(1, groups)
  assert.equal(e.group, 'base')
  assert(!e.expose())
  assert.equal(e.beginRound(), 'new')
  assert(e.expose())
  e.beginRound()
  assert(!e.expose())
  e.stage(2, [{ name: 'alt', weight: 1 }])
  assert.equal(e.group, 'new')
  e.disable()
  assert(!e.stage(2, groups))
  assert.equal(e.group, 'base')
  assert.equal(log.length, 1)
})
