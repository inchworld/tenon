import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, clock, deferred } from './runtime.mjs'
const tick = () => new Promise((resolve) => setImmediate(resolve))

for (const target of ['web', 'wechat', 'douyin']) {
  test(target + ' | budget respects sustained pressure, frame cap and shared memory hooks', () => {
    let notify,
      registered = 0,
      removed = 0
    const host = {
      onMemoryWarning(fn) {
        notify = fn
        registered++
      },
      offMemoryWarning(fn) {
        assert.equal(fn, notify)
        removed++
      },
    }
    const { createQuality } = runtime(target, { wx: host, tt: host })('quality')
    const changes = []
    const q = createQuality({
      startupMs: 1600,
      memoryMB: 8192,
      onChange: (t) => changes.push(t),
      budgets: { low: { pages: 0 } },
    })
    const low = createQuality({ memoryMB: 1024 })
    assert.equal(low.tier, 'low')
    assert.equal(q.tier, 'high')
    assert.equal(registered, target === 'web' ? 0 : 1)
    q.sample({ fps: 30, count: 120, p95: 34 }, 30)
    q.sample({ fps: 30, count: 120, p95: 34 }, 30)
    assert.equal(q.tier, 'high')
    for (let i = 0; i < 2; i++) q.sample({ fps: 40, count: 120, p95: 30 })
    assert.equal(q.tier, 'medium')
    if (notify) notify()
    else q.pressure()
    assert.equal(q.budget.pages, 0)
    for (let i = 0; i < 4; i++) q.sample({ fps: 60, count: 120, p95: 17 })
    assert.equal(q.tier, 'low')
    q.sample({ fps: 60, count: 120, p95: 17 })
    assert.equal(q.tier, 'medium')
    low.dispose()
    assert.equal(removed, 0)
    q.dispose()
    q.dispose()
    notify?.()
    q.pressure()
    assert.deepEqual(changes, ['medium', 'low', 'medium'])
    assert.equal(removed, target === 'web' ? 0 : 1)
  })
}
test('quality | missing off hook does not accumulate callbacks', () => {
  let registrations = 0,
    warning
  const use = runtime('wechat', {
    wx: {
      onMemoryWarning(fn) {
        warning = fn
        registrations++
      },
    },
  })
  const first = use('quality').createQuality()
  first.dispose()
  const next = use('quality').createQuality()
  warning()
  assert.equal(registrations, 1)
  assert.equal(first.tier, 'medium')
  assert.equal(next.tier, 'low')
  next.dispose()
})
test('metrics | target-relative streaks and nested stage durations', () => {
  const use = runtime(),
    stats = use('metrics').frameStats(60)
  for (const ms of [25, 25, 17, 51, 101, 201, 16]) stats.sample(ms)
  assert.equal(stats.read().slow, 3)
  assert.deepEqual(stats.budget(), {
    targetFps: 60,
    over: 5,
    longest: 3,
    above50: 3,
    above100: 2,
    above200: 1,
  })
  stats.reset()
  assert.equal(stats.budget().longest, 0)
  const low = use('metrics').frameStats(30)
  low.sample(33.33)
  assert.equal(low.budget().over, 0)
  let now = 0
  const timing = use('timing').createTimings(() => now)
  const first = timing.start('load')
  now = 2
  const second = timing.start('load')
  now = 4
  assert.equal(second(), 2)
  second()
  now = 10
  first()
  assert.deepEqual(timing.read(), [{ name: 'load', count: 2, totalMs: 12, worstMs: 10, meanMs: 6 }])
  const late = timing.start('stale')
  timing.reset()
  late()
  assert.deepEqual(timing.read(), [])
})
test('warmup | priority, frame budget, release on timeout and progress isolation', async () => {
  const { warmup } = runtime()('warmup'),
    timer = clock(),
    hang = deferred()
  let draw, cancelled
  const order = [],
    progress = []
  const batch = warmup(
    [
      {
        key: 'low',
        run() {
          order.push('low')
          throw Error('broken')
        },
      },
      {
        key: 'high',
        priority: 5,
        run(stop) {
          order.push('high')
          cancelled = stop
          return hang.promise
        },
      },
      {
        key: 'next',
        priority: 3,
        run() {
          order.push('next')
        },
      },
    ],
    {
      perFrame: 2,
      concurrency: 1,
      clock: timer,
      nextFrame(fn) {
        draw = fn
        return () => {
          draw = undefined
        }
      },
      progress(r) {
        progress.push(r.status)
        throw Error('observer')
      },
    },
  )
  await tick()
  assert.deepEqual(order, ['high'])
  timer.run()
  await tick()
  assert(cancelled())
  assert.deepEqual(order, ['high', 'next'])
  draw()
  assert.deepEqual(
    (await batch.done).map((r) => r.status),
    ['failed', 'timeout', 'ready'],
  )
  hang.resolve()
  await tick()
  assert.deepEqual(progress, ['timeout', 'ready', 'failed'])
  assert.equal(timer.tasks.size, 0)
  assert.throws(() => warmup([{ key: 'a' }, { key: 'a' }]), /Invalid/)
  assert.deepEqual(await warmup([]).done, [])
})
test('warmup | cancel an in-flight group and discard a pending draw', async () => {
  const timer = clock(),
    late = deferred()
  let cancelled,
    removed = 0
  const batch = runtime()('warmup').warmup(
    [
      {
        key: 'a',
        group: 'old',
        run(stop) {
          cancelled = stop
          return late.promise
        },
      },
      { key: 'b', group: 'old', run: assert.fail },
      { key: 'c', group: 'new', run: assert.fail },
    ],
    {
      perFrame: 1,
      clock: timer,
      nextFrame() {
        return () => removed++
      },
    },
  )
  await tick()
  batch.cancel('old')
  assert(cancelled())
  assert.equal(timer.tasks.size, 0)
  assert.equal(removed, 0)
  batch.cancel()
  batch.cancel()
  assert.equal(removed, 1)
  assert.deepEqual(
    (await batch.done).map((r) => r.status),
    ['cancelled', 'cancelled', 'cancelled'],
  )
  late.reject(Error('ignored'))
})
test('pool | warmup is bounded, invalid cached nodes are replaced and trim respects active nodes', () => {
  const destroyed = []
  const pool = runtime()('pool').createPool({
    capacity: 2,
    create: () => ({ ok: true }),
    valid: (n) => n.ok,
    reset: () => {},
    destroy: (n) => destroyed.push(n),
  })
  assert.equal(pool.prewarm(99), 2)
  const a = pool.borrow(),
    b = pool.borrow()
  pool.release(b)
  b.ok = false
  const c = pool.borrow()
  assert.notEqual(c, b)
  pool.release(c)
  pool.trim()
  assert.equal(pool.stats().idle, 0)
  assert.equal(pool.stats().active, 1)
  assert.deepEqual(destroyed, [b, c])
  pool.release(a)
  pool.dispose()
  assert.deepEqual(pool.stats(), {
    created: 3,
    active: 0,
    idle: 0,
    borrowed: 3,
    peak: 2,
    hits: 2,
    hitRate: 2 / 3,
    destroyed: 3,
  })
})
test('prefab | shared lazy load, reset, lease cleanup, retry and late disposal', async () => {
  const events = []
  const { createPrefabPool } = runtime('web', {
    cc: {
      instantiate: () => ({
        isValid: true,
        removeFromParent() {
          events.push('detach')
        },
        destroy() {
          events.push('destroy')
        },
      }),
    },
  })('prefab-pool')
  let calls = 0
  const lease = {
    value: {},
    release() {
      events.push('release')
    },
  }
  const pool = createPrefabPool({
    capacity: 1,
    async load() {
      if (++calls === 1) throw Error('cold')
      return lease
    },
    reset: () => events.push('reset'),
  })
  await assert.rejects(pool.ready(), /cold/)
  const [a, b] = await Promise.all([pool.borrow(), pool.borrow()])
  assert.equal(calls, 2)
  pool.release(a)
  assert.equal(a, await pool.borrow())
  assert.notEqual(a, b)
  pool.dispose()
  pool.dispose()
  assert.deepEqual(events, ['detach', 'reset', 'destroy', 'destroy', 'release'])
  const late = deferred()
  const pending = createPrefabPool({ capacity: 1, load: () => late.promise, reset: assert.fail })
  const result = pending.borrow()
  await tick()
  pending.dispose()
  late.resolve(lease)
  await assert.rejects(result, /disposed/)
  assert.equal(events.filter((e) => e === 'release').length, 2)
})
test('ui | independent groups, exclusive admission, stable priority, group close', async () => {
  const ui = runtime()('ui').createUI(),
    order = []
  const open = (key, priority = 0, group = 'a', policy = 'queue') =>
    ui.open({
      key,
      priority,
      group,
      policy,
      async load() {
        order.push(key)
        return {
          show() {
            return () => {}
          },
          dispose() {},
        }
      },
    })
  await open('active')
  assert.equal(await open('exclusive', 100, 'a', 'exclusive'), false)
  const low = open('low'),
    high = open('high', 10),
    tie = open('tie', 10)
  await open('other', 1, 'b')
  ui.close('active')
  assert(await high)
  ui.close('high')
  assert(await tie)
  ui.closeGroup('a')
  assert.equal(await low, false)
  assert.equal(ui.count, 1)
  assert.deepEqual(order, ['active', 'other', 'high', 'tie'])
  ui.dispose()
})
test('ui | closeGroup during load disposes the old panel after the key is reused', async () => {
  const ui = runtime()('ui').createUI(),
    old = deferred()
  let released = 0
  const request = ui.open({ key: 'x', group: 'a', load: () => old.promise })
  ui.closeGroup('a')
  assert.equal(await request, false)
  await ui.open({ key: 'x', group: 'a', load: async () => ({ show: () => () => {}, dispose() {} }) })
  old.resolve({
    show: assert.fail,
    dispose() {
      released++
    },
  })
  await tick()
  assert.equal(released, 1)
  assert.equal(ui.count, 1)
  ui.dispose()
})
test('pages | trim keeps the most recent cache entry and never destroys the visible page early', () => {
  const gone = []
  const pages = runtime('web', {
    cc: {
      instantiate: (p) => ({
        isValid: true,
        removeFromParent() {},
        destroy() {
          gone.push(p)
        },
      }),
    },
  })('pages').createPages({ addChild() {} })
  for (const name of ['a', 'b', 'c']) pages.mount(name, () => {}, true)
  pages.trim(1)
  assert.deepEqual(gone, ['a', 'b'])
  assert.equal(pages.cached, 1)
  pages.trim()
  assert.equal(pages.cached, 0)
  assert.equal(gone.length, 2)
  pages.dispose()
  assert.equal(gone.length, 3)
})
