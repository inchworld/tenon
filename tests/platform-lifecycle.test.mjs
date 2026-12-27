import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { runtime, memory, clock } from './runtime.mjs'

for (const target of ['wechat', 'douyin']) {
  const load = (host, extra) => runtime(target, { [target === 'wechat' ? 'wx' : 'tt']: host, ...extra })
  function visibility() {
    const show = new Set(),
      hide = new Set()
    return {
      show,
      hide,
      onShow: (fn) => show.add(fn),
      onHide: (fn) => hide.add(fn),
      offShow: (fn) => show.delete(fn),
      offHide: (fn) => hide.delete(fn),
    }
  }
  test(target + ' | services created while hidden share the last observed foreground state', async () => {
    const host = visibility()
    const use = load(host)
    const { onForeground } = use('lifecycle')
    const first = [],
      late = []
    const off = onForeground((shown) => first.push(shown))
    const [hide] = host.hide
    hide()
    hide()
    const release = onForeground((shown) => late.push(shown))
    const store = memory(),
      timer = clock()
    const save = use('save').createGameSave({ gameId: 'test', defaults: { n: 1 }, store, clock: timer })
    await save.load()
    save.update({ n: 2 })
    assert.equal(store.map.size, 1)
    assert(!save.dirty)
    assert.equal(timer.tasks.size, 0)
    assert.equal(host.show.size + host.hide.size, 2)
    off()
    const [show] = host.show
    show()
    assert.deepEqual(first, [true, false])
    assert.deepEqual(late, [false, true])
    save.update({ n: 3 })
    assert(save.dirty)
    save.dispose()
    assert.equal(host.show.size + host.hide.size, 2)
    release()
    assert.equal(host.show.size + host.hide.size, 0)
    const fresh = onForeground((shown) => late.push(shown))
    hide()
    assert.deepEqual(late, [false, true, true])
    fresh()
  })
  test(target + ' | registration rolls back and late callbacks cannot outlive release', () => {
    const host = visibility()
    const { onForeground } = load(host)('lifecycle')
    const register = host.onHide
    host.onHide = (fn) => {
      register(fn)
      throw Error('onHide')
    }
    assert.throws(() => onForeground(assert.fail), /onHide/)
    assert.equal(host.show.size + host.hide.size, 0)
    host.onHide = register
    assert.throws(
      () =>
        onForeground(() => {
          throw Error('replay')
        }),
      /replay/,
    )
    assert.equal(host.show.size + host.hide.size, 0)
    const values = []
    const off = onForeground((value) => values.push(value))
    const [hide] = host.hide
    host.offHide = () => {
      throw Error('offHide')
    }
    assert.throws(off, /offHide/)
    off()
    hide()
    assert.equal(host.show.size, 0)
    assert.deepEqual(values, [true])
  })
  test(target + ' | one faulty observer cannot prevent background saving', async () => {
    const host = visibility()
    const use = load(host)
    const off = use('lifecycle').onForeground((shown) => {
      if (!shown) throw Error('observer')
    })
    const store = memory()
    const save = use('save').createGameSave({ gameId: 'test', defaults: { n: 1 }, store, clock: clock() })
    await save.load()
    save.update({ n: 2 })
    const [hide] = host.hide
    assert.throws(hide, /observer/)
    assert(!save.dirty)
    assert.equal(store.map.size, 1)
    save.dispose()
    off()
  })
  test(target + ' | entry and update releases only remove their own subscription', () => {
    let show, ready
    const use = load({
      onShow(fn) {
        assert(!show)
        show = fn
      },
      getLaunchOptionsSync: () => ({ scene: 'cold' }),
      getUpdateManager: () => ({
        onUpdateReady(fn) {
          assert(!ready)
          ready = fn
        },
        onUpdateFailed() {},
      }),
    })
    const { onEntry, currentEntry } = use('launch')
    const { onUpdate } = use('update')
    const entries = [],
      states = []
    const entry = (value) => entries.push(value.scene)
    const update = (value) => states.push(value)
    const oldEntry = onEntry(entry),
      oldUpdate = onUpdate(update)
    oldEntry()
    oldUpdate()
    const first = onEntry((value) => {
      if (value.scene === 'hot') {
        value.query.id = 'changed'
        releaseEntry()
      }
    })
    const second = onUpdate((value) => {
      if (value === 'ready') releaseUpdate()
    })
    const releaseEntry = onEntry(entry),
      releaseUpdate = onUpdate(update)
    const lastEntry = onEntry(entry),
      lastUpdate = onUpdate(update)
    oldEntry()
    oldUpdate()
    show({ scene: 'hot', query: { id: 'original' } })
    ready()
    assert.deepEqual(entries, ['cold', 'cold', 'cold', 'hot'])
    assert.deepEqual(states, ['checking', 'checking', 'checking', 'ready'])
    assert.equal(currentEntry().query.id, 'original')
    for (const off of [first, second, lastEntry, lastUpdate]) off()
  })
  test(target + ' | failed application hooks can be retried without accepting stale signals', () => {
    let failed = true
    const shows = [],
      ready = [],
      removed = []
    const manager = {
      onUpdateReady(fn) {
        ready.push(fn)
      },
      onUpdateFailed() {
        if (failed) throw Error('registration')
      },
    }
    const use = load({
      getLaunchOptionsSync: () => ({ scene: 'cold' }),
      onShow(fn) {
        shows.push(fn)
        if (failed) throw Error('registration')
      },
      offShow(fn) {
        removed.push(fn)
      },
      getUpdateManager: () => manager,
    })
    const { onEntry } = use('launch')
    const { onUpdate } = use('update')
    assert.throws(() => onEntry(assert.fail), /registration/)
    assert.deepEqual(removed, [shows[0]])
    assert.throws(() => onUpdate(assert.fail), /registration/)
    failed = false
    const entries = [],
      states = []
    const offEntry = onEntry(({ scene }) => entries.push(scene))
    const offUpdate = onUpdate((value) => states.push(value))
    shows[0]({ scene: 'stale' })
    ready[0]()
    assert.deepEqual(entries, ['cold'])
    assert.deepEqual(states, ['checking'])
    shows[1]({ scene: 'new' })
    ready[1]()
    assert.deepEqual(entries, ['cold', 'new'])
    assert.deepEqual(states, ['checking', 'ready'])
    offEntry()
    offUpdate()
  })
  test(target + ' | a nested visibility change supersedes the interrupted delivery', () => {
    const host = visibility()
    const { onForeground } = load(host)('lifecycle')
    let nested = false
    const off = onForeground((shown) => {
      if (shown || nested) return
      nested = true
      for (const show of host.show) show()
      for (const hide of host.hide) hide()
    })
    const values = []
    const release = onForeground((shown) => values.push(shown))
    for (const hide of host.hide) hide()
    assert.deepEqual(values, [true, false])
    off()
    release()
  })
  test(target + ' | entry and update observers isolate errors and stop stale deliveries', () => {
    let show, ready, check, fail
    const use = load({
      onShow: (fn) => (show = fn),
      getLaunchOptionsSync: () => ({ scene: 'cold' }),
      getUpdateManager: () => ({
        onCheckForUpdate: (fn) => (check = fn),
        onUpdateReady: (fn) => (ready = fn),
        onUpdateFailed: (fn) => (fail = fn),
      }),
    })
    const { onEntry, currentEntry } = use('launch')
    const { onUpdate } = use('update')
    const entries = [],
      states = []
    const bad = () => {
      throw Error('observer')
    }
    assert.throws(() => onEntry(bad), /observer/)
    assert.throws(() => onUpdate(bad), /observer/)
    const first = onEntry((entry) => {
      if (entry.scene === 'bad') bad()
      if (entry.scene === 'old') show({ scene: 'latest', referrerInfo: { appId: 'app' } })
      if (entry.referrerInfo) entry.referrerInfo.appId = 'mutated'
    })
    const second = onUpdate((state) => {
      if (state === 'failed') bad()
      if (state === 'downloading') ready()
    })
    const offEntry = onEntry(({ scene }) => entries.push(scene))
    const offUpdate = onUpdate((state) => states.push(state))
    assert.throws(() => show({ scene: 'bad' }), /observer/)
    assert.throws(fail, /observer/)
    show({ scene: 'old' })
    check({ hasUpdate: true })
    assert.deepEqual(entries, ['cold', 'bad', 'latest'])
    assert.deepEqual(states, ['checking', 'failed', 'ready'])
    assert.equal(currentEntry().referrerInfo.appId, 'app')
    for (const off of [first, second, offEntry, offUpdate]) off()
  })
  test(target + ' | observers see events triggered during their initial replay', () => {
    let show, ready
    const use = load({
      onShow: (fn) => (show = fn),
      getLaunchOptionsSync: () => ({ scene: 'cold' }),
      getUpdateManager: () => ({ onUpdateReady: (fn) => (ready = fn), onUpdateFailed() {} }),
    })
    const entries = [],
      states = []
    const offEntry = use('launch').onEntry(({ scene }) => {
      entries.push(scene)
      if (scene === 'cold') show({ scene: 'hot' })
    })
    const offUpdate = use('update').onUpdate((state) => {
      states.push(state)
      if (state === 'checking') ready()
    })
    assert.deepEqual(entries, ['cold', 'hot'])
    assert.deepEqual(states, ['checking', 'ready'])
    offEntry()
    offUpdate()
  })
  test(target + ' | a timed-out recorder must drain before its manager can be reused', async () => {
    const timers = new Map()
    function manager() {
      const listeners = new Map()
      return {
        listeners,
        start() {},
        stop() {},
        on: (name, fn) => listeners.set(name, fn),
        off: (name) => listeners.delete(name),
        onStop: (fn) => listeners.set('stop', fn),
        offStop: () => listeners.delete('stop'),
        onError: (fn) => listeners.set('error', fn),
        offError: () => listeners.delete('error'),
      }
    }
    let current = manager()
    const { recordGame } = load(
      { getGameRecorder: () => current, getGameRecorderManager: () => current },
      {
        setTimeout: (fn, ms) => {
          timers.set(fn, ms)
          return fn
        },
        clearTimeout: (fn) => timers.delete(fn),
      },
    )('recording')
    const first = current
    const timeout = async () => {
      const pending = recordGame(20).stop()
      for (const [fn, ms] of [...timers]) if (ms === 5000) fn()
      assert.match((await pending).error.message, /timeout/)
      assert.equal(timers.size, 0)
      assert.throws(() => recordGame(20), /busy/)
    }
    await timeout()
    const late = current.listeners.get('stop')
    current = manager()
    const second = recordGame(20)
    late({ duration: 3000, videoPath: 'old' })
    assert.equal(first.listeners.size, 0)
    current.listeners.get('error')(Error('current'))
    assert.match((await second.done).error.message, /current/)
    current = first
    await timeout()
    late({ duration: 3000, videoPath: 'old' })
    assert.throws(() => recordGame(20), /busy/)
    current.listeners.get('error')(Error('late'))
    const last = recordGame(20)
    current.listeners.get('stop')({ duration: 1000, videoPath: 'new' })
    assert((await last.done).clip)
    assert.equal(current.listeners.size + timers.size, 0)
  })
}

test('douyin | an unremovable recording hook is shared per manager and releases its session', async () => {
  for (const removable of [undefined, 'stop', 'error']) {
    const stop = new Set(),
      error = new Set()
    const native = {
      start() {},
      stop() {
        for (const fn of stop) fn({ videoPath: 'clip' })
      },
      onStop: (fn) => stop.add(fn),
      onError: (fn) => error.add(fn),
      offStop: removable === 'stop' ? (fn) => stop.delete(fn) : undefined,
      offError: removable === 'error' ? (fn) => error.delete(fn) : undefined,
    }
    const tt = { getGameRecorderManager: () => native }
    const { recordGame } = runtime('douyin', { tt })('recording')
    for (let i = 0; i < 50; i++) {
      const session = recordGame()
      assert.equal(stop.size, 1)
      assert.equal(error.size, 1)
      if (i % 2) {
        for (const fn of error) fn(Error('failed'))
        assert.match((await session.done).error.message, /failed/)
      } else assert((await session.stop()).clip)
      assert.equal(stop.size, removable === 'stop' ? 0 : 1)
      assert.equal(error.size, removable === 'error' ? 0 : 1)
    }
  }
})

test('web | use current document state again after the last subscriber disconnects', () => {
  const changes = new Set(),
    calls = []
  const document = {
    hidden: true,
    addEventListener: (_, fn) => changes.add(fn),
    removeEventListener: (_, fn) => changes.delete(fn),
  }
  const { onForeground } = runtime('web', { document })('lifecycle')
  const off = onForeground((shown) => calls.push(shown))
  const [change] = changes
  off()
  document.hidden = false
  const release = onForeground((shown) => calls.push(shown))
  document.hidden = true
  change()
  assert.deepEqual(calls, [false, true])
  for (const fn of changes) fn()
  release()
  assert.deepEqual(calls, [false, true, false])
  assert.equal(changes.size, 0)
})

test('wechat | rejected asynchronous destruction cannot change a completed reward', async () => {
  let close
  const video = {
    onClose: (fn) => {
      close = fn
    },
    onError() {},
    async show() {
      close({ isEnded: true })
    },
    async destroy() {
      throw Error('destroy')
    },
  }
  const wx = { createRewardedVideoAd: () => video }
  const ads = runtime('wechat', { wx })('ads').createAds({ first: 'id' }, { showFirst: true })
  assert.equal((await ads.showRewarded('first')).status, 'completed')
  await tick()
  assert.equal((await ads.showRewarded('first')).status, 'unavailable')
  ads.dispose()
})

test('Creator visibility rolls back partial registration and ignores old callbacks', () => {
  const listeners = new Map(),
    calls = []
  const game = {
    on(name, fn) {
      listeners.set(name, fn)
      if (name === 'hide') throw Error('registration')
    },
    off(name) {
      listeners.delete(name)
    },
  }
  const cc = { game, Game: { EVENT_SHOW: 'show', EVENT_HIDE: 'hide' } }
  const { onGameVisibility } = runtime('web', { cc })('lifecycle')
  assert.throws(() => onGameVisibility(assert.fail), /registration/)
  assert.equal(listeners.size, 0)
  game.on = (name, fn) => listeners.set(name, fn)
  const off = onGameVisibility((value) => calls.push(value))
  const hide = listeners.get('hide')
  hide()
  off()
  hide()
  assert.deepEqual(calls, [false])
  assert.equal(listeners.size, 0)
})
