import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { runtime, deferred, memory } from './runtime.mjs'

test('events | reuse a stable snapshot, honour removals and isolate nested additions', () => {
  let copies = 0
  class CountedArray extends Array {
    static from(...args) {
      copies++
      return Array.from(...args)
    }
  }
  const events = runtime('web', { Array: CountedArray })('core').createEvents()
  const log = []
  events.on('a', (n) => {
    log.push(n)
    if (n === 1) {
      cancel()
      events.on('a', (x) => log.push(10 * x))
      events.emit('a', 2)
    }
  })
  const cancel = events.on('a', () => assert.fail('removed listener ran'))
  events.emit('a', 1)
  events.emit('a', 3)
  assert.deepEqual(log, [1, 2, 20, 3, 30])
  const before = copies
  for (let i = 0; i < 100; i++) events.emit('a', 4)
  assert.equal(copies, before)
})

test('preload | a stalled sibling does not accumulate race handlers, limits recover', async () => {
  const seen = new WeakSet()
  let repeated = 0
  class TrackedPromise extends Promise {
    static race(tasks) {
      for (const task of tasks) {
        if (seen.has(task)) repeated++
        seen.add(task)
      }
      return super.race(tasks)
    }
  }
  const { preload } = runtime('web', { Promise: TrackedPromise })('asset')
  const first = deferred(),
    slow = deferred()
  let limited = true,
    started = 0,
    live = 0,
    peak = 0
  const items = Array.from({ length: 1000 }, (_, i) => i)
  const work = preload(
    items,
    async (i) => {
      started++
      peak = Math.max(peak, ++live)
      if (!i) await first.promise
      if (i === 1) await slow.promise
      await Promise.resolve()
      live--
      if (i === 7) throw Error('missing')
    },
    3,
    () => limited,
  )
  assert.equal(started, 1)
  limited = false
  first.resolve()
  await tick()
  assert.equal(started, items.length)
  assert.equal(peak, 3)
  slow.resolve()
  assert.deepEqual(await work, [7])
  assert.equal(repeated, 0)
  assert.equal(live, 0)
  assert.deepEqual(await preload([], async () => {}), [])
  assert.deepEqual(
    await preload([1, 2], () => {
      throw Error('sync')
    }),
    [1, 2],
  )
})

test('storage | validated bytes skip repeat parsing without sharing mutable reads or hiding newer saves', () => {
  const db = memory()
  let parses = 0
  const json = {
    stringify: JSON.stringify,
    parse(raw) {
      parses++
      return JSON.parse(raw)
    },
  }
  const storage = runtime('web', { JSON: json })('storage').createStorage('app', db)
  const slot = storage.slot('x', { version: 1, valid: (v) => Number.isInteger(v?.n) })
  slot.write({ n: 1 })
  slot.write({ n: 2 })
  parses = 0
  slot.write({ n: 2 })
  assert.equal(parses, 0)
  slot.write({ n: 3 })
  assert.equal(parses, 1)
  slot.read().value.n = 10
  assert.equal(slot.read().value.n, 3)
  const key = 'tenon:app:x'
  const future = '{"version":2,"value":{"n":8}}'
  for (const suffix of [':candidate', ':backup', '']) {
    const old = db.get(key + suffix)
    db.set(key + suffix, future)
    const before = [...db.map]
    assert.throws(() => slot.write({ n: 3 }), /future/)
    assert.throws(() => slot.write({ n: 4 }), /future/)
    assert.deepEqual([...db.map], before)
    if (old === null) db.remove(key + suffix)
    else db.set(key + suffix, old)
  }
  db.set(key, '?')
  assert.equal(slot.read().value.n, 2)
  slot.write({ n: 4 })
  assert.equal(JSON.parse(db.get(key + ':backup')).value.n, 2)
  assert.equal(slot.read().value.n, 4)
})

test('storage | lazy snapshots coalesce, retain failed work and respect immediate commits', () => {
  const db = memory()
  let fail = false,
    writes = 0,
    snapshots = 0
  const store = {
    ...db,
    set(k, v) {
      if (fail) throw Error('quota')
      writes++
      db.set(k, v)
    },
  }
  const slot = runtime()('storage')
    .createStorage('app', store)
    .slot('x', { version: 1, valid: Number.isInteger })
  slot.write(0)
  writes = 0
  for (let i = 1; i <= 100; i++)
    slot.defer(() => {
      snapshots++
      return i
    })
  assert.equal(slot.read().value, 0)
  assert.equal(snapshots + writes, 0)
  assert(slot.dirty && slot.flush())
  assert.equal(snapshots, 1)
  assert.equal(writes, 3)
  assert.equal(slot.read().value, 100)
  assert(!slot.dirty && !slot.flush())
  slot.defer(() => 200)
  fail = true
  assert.throws(slot.flush, /quota/)
  assert(slot.dirty)
  fail = false
  slot.flush()
  assert.equal(slot.read().value, 200)
  slot.defer(() => 300)
  slot.write(400)
  assert(!slot.flush())
  assert.equal(slot.read().value, 400)
})

test('example | buffered progress coalesces on a timer and saves on hide or exit', () => {
  const timers = new Set(),
    hooks = new Map(),
    db = memory()
  const cc = {
    game: { on: (key, fn) => hooks.set(key, fn), off: (key) => hooks.delete(key) },
    Game: { EVENT_SHOW: 'show', EVENT_HIDE: 'hide' },
    _decorator: { ccclass: () => (type) => type },
    Component: class {},
  }
  const use = runtime('web', {
    cc,
    setTimeout(fn) {
      timers.add(fn)
      return fn
    },
    clearTimeout: (fn) => timers.delete(fn),
    localStorage: { getItem: db.get, setItem: db.set, removeItem: db.remove },
  })
  const progress = use('examples/release').bufferedProgress('demo', assert.fail)
  progress.change(1)
  progress.change(2)
  assert.equal(timers.size, 1)
  assert(!progress.read().found)
  for (const fn of timers) fn()
  assert.equal(progress.read().value, 2)
  progress.change(3)
  hooks.get('hide')()
  assert.equal(progress.read().value, 3)
  progress.change(4)
  progress.dispose()
  assert.equal(progress.read().value, 4)
  assert.equal(timers.size + hooks.size, 0)
})

test('audio | stable and muted gains avoid writes, interpolation stops and unmute restores', () => {
  const writes = []
  const music = {
    set volume(v) {
      writes.push(v)
    },
    get volume() {
      return writes.at(-1)
    },
  }
  const audio = runtime()('audio').createAudio(music, {}, { music: 0.5 }, () => () => {})
  for (let i = 0; i < 600; i++) audio.duck(1, 0.1)
  assert.deepEqual(writes, [0.5])
  for (let i = 0; i < 600; i++) audio.duck(0.5, 0.1)
  assert.equal(music.volume, 0.25)
  assert(writes.length < 150)
  audio.setMuted(true)
  const count = writes.length
  audio.duck(1)
  assert.equal(writes.length, count)
  audio.setMuted(false)
  assert.equal(music.volume, 0.5)
  assert.throws(() => audio.duck(1, -1), RangeError)
  audio.dispose()
})

for (const target of ['wechat', 'douyin']) {
  test(target + ' | skip unchanged frame requests, retry errors and force foreground updates', () => {
    const calls = []
    const host = {
      setPreferredFramesPerSecond(rate) {
        calls.push(rate)
        if (calls.length === 1) throw Error('transient')
      },
    }
    const game = { frameRate: 60 }
    const { applyFrameRate } = runtime(target, {
      cc: { game },
      [target === 'wechat' ? 'wx' : 'tt']: host,
    })('performance')
    for (let i = 0; i < 600; i++) applyFrameRate(60)
    applyFrameRate(60, true)
    applyFrameRate(30)
    applyFrameRate(30)
    assert.deepEqual(calls, [60, 60, 60, 30])
    assert.equal(game.frameRate, 30)
  })
}

test('web | reuse a single inset probe and read fresh styles after layout changes', () => {
  let created = 0,
    attached = 0,
    top = 2
  const body = {
    appendChild(node) {
      attached++
      node.parentNode = this
    },
  }
  const document = {
    body,
    createElement() {
      created++
      return {
        style: {},
        remove() {
          this.parentNode = null
        },
      }
    },
  }
  const window = { innerWidth: 400, innerHeight: 600, getComputedStyle: () => ({ paddingTop: top + 'px' }) }
  const { deviceInfo } = runtime('web', { window, document })('device')
  assert.equal(deviceInfo().safeArea.top, 2)
  top = 20
  assert.equal(deviceInfo().safeArea.top, 20)
  assert.equal(attached, 1)
  document.body = { ...body }
  deviceInfo()
  assert.equal(attached, 2)
  assert.equal(created, 1)
})

test('pages | LRU capacity, explicit eviction and clearing keep active nodes alive until exit', () => {
  const destroyed = []
  const cc = {
    instantiate: (id) => ({
      isValid: true,
      removeFromParent() {},
      destroy() {
        this.isValid = false
        destroyed.push(id)
      },
    }),
  }
  const { createPages } = runtime('web', { cc })('pages')
  const parent = { addChild() {} }
  assert.throws(() => createPages(parent, -1), RangeError)
  const pages = createPages(parent, 2)
  const mount = (id) => pages.mount(id, () => {}, true)
  const a = mount('a')
  mount('b')
  assert.equal(mount('a'), a)
  const c = mount('c')
  assert.deepEqual(destroyed, ['b'])
  pages.evict('a')
  assert(!a.isValid)
  pages.clearCache()
  assert(c.isValid)
  pages.clear()
  pages.dispose()
  assert.deepEqual(destroyed, ['b', 'a', 'c'])
  const none = createPages(parent, 0)
  none.mount('d', () => {}, true)
  none.clear()
  assert.equal(destroyed.at(-1), 'd')
})
