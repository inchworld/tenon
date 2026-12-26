import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, clock, memory, deferred } from './runtime.mjs'
const use = runtime()
test('core | reverse cleanup, exceptions, timer cancellation and unsubscription', () => {
  const { createScope, createEvents } = use('core')
  const c = clock(),
    events = createEvents(),
    scope = createScope(c),
    log = []
  const off = events.on('go', (n) => log.push(n))
  events.emit('go', 0)
  off()
  off()
  events.emit('go', 99)
  scope.own(() => log.push(1))
  scope.own(() => {
    throw Error('stop')
  })
  scope.own(() => log.push(2))
  scope.after(10, () => log.push(3))
  c.run()
  scope.after(1, () => log.push(4))
  assert.equal(scope.dispose().length, 1)
  scope.dispose()
  c.run()
  assert.equal(c.tasks.size, 0)
  assert.deepEqual(log, [0, 3, 2, 1])
})
test('core | stale unsubscribe cannot detach a replacement listener', () => {
  const events = use('core').createEvents()
  const log = []
  const listen = (value) => log.push(value)
  const old = events.on('tick', listen)
  old()
  const current = events.on('tick', listen)
  old()
  events.emit('tick', 1)
  current()
  events.emit('tick', 2)
  assert.deepEqual(log, [1])
})
test('config | validation and deep readonly copy', async () => {
  const { loadConfig } = use('config')
  const value = { a: [0] }
  const got = await loadConfig(
    async () => value,
    (d) => d.a[0] === 0,
  )
  assert.throws(() => got.a.push(1))
  value.a.push(2)
  assert.deepEqual(got, { a: [0] })
  await assert.rejects(
    loadConfig(
      async () => 1,
      () => false,
    ),
    /Invalid/,
  )
})
test('asset | Creator bundle coalescing, refcounts, retry and late release', async () => {
  let calls = 0,
    loads = 0,
    refs = 0
  const asset = {
    addRef() {
      refs++
    },
    decRef() {
      refs--
    },
  }
  const bundle = {
    load(path, type, callback) {
      loads++
      callback(loads === 1 ? Error('retry') : null, asset)
    },
  }
  const cc = {
    assetManager: {
      getBundle() {
        return null
      },
      loadBundle(name, cb) {
        calls++
        cb(null, bundle)
      },
    },
  }
  const { createAssets } = runtime('web', { cc })('asset')
  const owner = createAssets()
  const take = () => owner.acquire('one', Object, 'level')
  await assert.rejects(take(), /retry/)
  const [a, b] = await Promise.all([take(), take()])
  assert.equal(loads, 2)
  assert.equal(calls, 2)
  assert.equal(refs, 2)
  a.release()
  a.release()
  assert.equal(refs, 1)
  owner.dispose()
  b.release()
  assert.equal(refs, 0)
  const pending = deferred()
  const other = createAssets(() => pending.promise)
  const late = other.acquire('two', Object)
  other.dispose()
  pending.resolve(asset)
  await assert.rejects(late, /disposed/)
  assert.equal(refs, 0)
})
test('G | 100 singleton masked opens, queue, cancelled loads and scene re-entry', async () => {
  const { createUI } = use('ui')
  let masks = 0,
    live = 0,
    shows = 0
  const panel = () => {
    live++
    return {
      show(layer, mask) {
        assert.equal(layer, 'popup')
        assert(mask)
        shows++
        masks++
        return () => masks--
      },
      dispose() {
        live--
      },
    }
  }
  const ui = createUI()
  const one = { key: 'one', queue: true, load: async () => panel() }
  for (let i = 0; i < 100; i++) {
    const open = ui.open(one)
    assert.equal(ui.open(one), open)
    await open
    ui.close('one')
    ui.close('one')
    assert.equal(masks + live + ui.count, 0)
  }
  await ui.open(one)
  const next = ui.open({ ...one, key: 'two' })
  assert.equal(live, 1)
  ui.close('one')
  assert(await next)
  ui.dispose()
  for (let i = 0; i < 30; i++) {
    const scene = createUI(),
      task = deferred()
    const p = scene.open({ ...one, load: () => task.promise })
    if (i % 2) scene.close('one')
    scene.dispose()
    task.resolve(panel())
    assert.equal(await p, false)
    await Promise.resolve()
    assert.equal(masks + live + scene.count, 0)
  }
  assert.equal(shows, 102)
})
test('G | opening a queued popup during cleanup loads and releases it once', async () => {
  const ui = use('ui').createUI()
  const log = []
  const next = {
    key: 'next',
    queue: true,
    async load() {
      log.push('load')
      return {
        show() {
          log.push('show')
          return () => log.push('hide')
        },
        dispose: () => log.push('dispose'),
      }
    },
  }
  let opened
  await ui.open({
    key: 'first',
    queue: true,
    load: async () => ({
      show: () => () => {
        opened = ui.open(next)
      },
      dispose() {},
    }),
  })
  ui.close('first')
  assert.equal(ui.open(next), opened)
  assert.equal(await opened, true)
  ui.dispose()
  assert.deepEqual(log, ['load', 'show', 'hide', 'dispose'])
  assert.equal(ui.count, 0)
})
test('G | cleanup cancelling the next popup advances the queue only once', async () => {
  const ui = use('ui').createUI()
  const loads = []
  const open = (key, hide = () => {}) =>
    ui.open({
      key,
      queue: true,
      async load() {
        loads.push(key)
        return { show: () => hide, dispose() {} }
      },
    })
  await open('first', () => ui.close('second'))
  const second = open('second')
  const third = open('third')
  ui.close('first')
  assert.equal(await second, false)
  assert.equal(await third, true)
  assert.deepEqual(loads, ['first', 'third'])
  ui.dispose()
})
test('G | pool bounds, ownership and reset', () => {
  let destroyed = 0
  const options = {
    create: () => ({ n: 0 }),
    reset: (o) => (o.n = 0),
    destroy: () => destroyed++,
    capacity: 1,
  }
  const pool = use('pool').createPool(options),
    other = use('pool').createPool(options)
  const a = pool.borrow(),
    b = pool.borrow()
  a.n = 42
  assert.throws(() => other.release(a))
  pool.release(a)
  pool.release(b)
  assert.throws(() => pool.release(a))
  assert.equal(destroyed, 1)
  assert.equal(pool.borrow().n, 0)
  pool.dispose()
  pool.dispose()
  assert.equal(destroyed, 2)
  assert.throws(() => pool.borrow())
})
test('G/L | real settings example, visibility, overlapping holds, pause, scene and restart', () => {
  const listeners = new Set(),
    db = memory()
  const document = {
    hidden: false,
    addEventListener: (k, f) => listeners.add(f),
    removeEventListener: (k, f) => listeners.delete(f),
  }
  const app = runtime('web', {
    document,
    localStorage: { getItem: db.get, setItem: db.set, removeItem: db.remove },
  })
  const { settings } = app('examples/settings')
  const channel = () => ({
    plays: 0,
    play() {
      this.plays++
    },
    pause() {
      this.paused = true
    },
    stop() {
      this.stopped = true
    },
  })
  const music = channel(),
    fx = channel()
  const hide = (value) => {
    document.hidden = value
    listeners.forEach((f) => f())
  }
  const first = settings('a', music, fx)
  const a = first.audio
  a.setMusicVolume(0.73)
  a.setEffectsVolume(0.21)
  a.playMusic({})
  a.playEffect({})
  assert.equal(fx.plays, 1)
  hide(true)
  a.setPaused(true)
  hide(false)
  assert.equal(music.plays, 1)
  a.setPaused(false)
  assert.equal(music.plays, 2)
  const release = a.holdForAd(),
    other = a.holdForAd()
  release()
  release()
  assert.equal(music.plays, 2)
  first.toggle()
  hide(true)
  other()
  hide(false)
  a.playMusic({})
  a.playEffect({})
  assert.equal(music.plays, 2)
  assert.equal(fx.plays, 1)
  assert.equal(music.volume, 0)
  assert.equal(fx.volume, 0)
  a.dispose()
  a.dispose()
  assert.equal(listeners.size, 0)
  const second = settings('a', music, fx)
  second.audio.playMusic({})
  assert.equal(music.plays, 2)
  second.toggle()
  assert.equal(music.plays, 3)
  assert.equal(music.volume, 0.73)
  assert.equal(fx.volume, 0.21)
  second.audio.dispose()
  assert.equal(listeners.size, 0)
})
test('H | missing, JSON empty values, corruption recovery, high version guard', () => {
  const { createStorage } = use('storage')
  const db = memory(),
    schema = { version: 1, valid: () => true }
  const slot = (id) => createStorage(id, db).slot('k', schema)
  const a = slot('a'),
    b = slot('b')
  assert.deepEqual(a.read(), { found: false })
  for (const v of ['', 0, false, null]) {
    a.write(v)
    assert.equal(a.read().value, v)
  }
  assert.equal(b.read().found, false)
  b.write(12)
  db.set('tenon:a:k', 'bad')
  assert.equal(a.read().recovered, true)
  assert.equal(a.read().value, false)
  db.set('tenon:a:k:backup', 'bad')
  assert.throws(() => a.read(), /corrupt/)
  db.set('tenon:a:k', '{"version":5,"value":7}')
  assert.throws(() => a.read(), /future/)
  assert.throws(() => a.write(0), /future/)
  assert.equal(b.read().value, 12)
})
test('H | fail each candidate, backup, active and cleanup operation during migration', () => {
  for (let fail = 1; fail <= 4; fail++) {
    const db = memory(),
      { createStorage } = use('storage')
    const slot = (store, version) =>
      createStorage('a', store).slot('key', {
        version,
        valid: (v) => typeof v === 'number',
        migrate: { 1: (v) => v + 1, 2: (v) => v * 2 },
      })
    slot(db, 1).write(10)
    let count = 0
    const write =
      (fn) =>
      (...args) => {
        if (++count === fail) throw Error('quota')
        fn(...args)
      }
    const faulty = { ...db, set: write(db.set), remove: write(db.remove) }
    assert.throws(() => slot(faulty, 3).read(), /quota/)
    if (fail < 4) assert.equal(slot(db, 1).read().value, 10)
    else assert.throws(() => slot(db, 1).write(1), /future/)
    assert.equal(slot(db, 3).read().value, 22)
    assert.equal(JSON.parse(db.get('tenon:a:key:backup')).value, 10)
  }
})
