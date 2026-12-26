import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { runtime, memory, deferred } from './runtime.mjs'
import { pkg, read } from '../tools/files.mjs'

test('ad placements, synchronous first show, one retry, observer isolation', async () => {
  let close,
    attempts = 0,
    shown = 0,
    loads = 0
  const video = {
    onClose(fn) {
      close = fn
    },
    onError() {},
    async show() {
      if (++attempts === 1) throw Error('cold')
    },
    async load() {
      loads++
    },
  }
  const driver = { supported: () => true, create: () => video, reset() {} }
  const ads = runtime()('ads').createAds({ hint: 'h', off: ' ' }, { driver, showFirst: true })
  assert(!ads.isSupported('off') && !ads.isSupported('constructor') && ads.isSupported('hint'))
  const task = ads.showRewarded('hint', () => {
    shown++
    throw Error('analytics')
  })
  assert.equal(attempts, 1)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([attempts, loads, shown], [2, 1, 1])
  close({ isEnded: true })
  close({ isEnded: false })
  assert.equal((await task).status, 'completed')
  assert.equal(shown, 1)
  ads.dispose()
  assert(!ads.isSupported('hint'))
  assert.equal(runtime()('preview').previewAd('completed'), undefined)
  assert(!runtime()('environment').isPreview())
})

test('analytics enablement, event mapping, validation, failure isolation', () => {
  const calls = [],
    errors = []
  const { createAnalytics } = runtime()('analytics')
  const options = {
    events: { play: 'start' },
    common: { v: 2 },
    send: (...args) => !!calls.push(args),
    onError: (e) => errors.push(e),
  }
  const tracker = createAnalytics(options)
  assert(!createAnalytics({ ...options, enabled: false }).track('play'))
  assert(!tracker.track('constructor'))
  assert(!tracker.track('play', { n: Infinity }))
  assert(tracker.track('play', { ok: true }))
  assert.deepEqual(calls, [['start', { v: 2, ok: true }]])
  assert.deepEqual(errors, ['play'])
  assert(
    !createAnalytics({
      send() {
        throw Error()
      },
      onError() {
        throw Error()
      },
    }).track('x'),
  )
})
test('share menu unregisters its own listeners and forwards target-specific fields', async () => {
  let app, timeline, menus, request
  const wx = {
    onShareAppMessage(fn) {
      app = fn
    },
    offShareAppMessage(fn) {
      assert.equal(fn, app)
      app = null
    },
    onShareTimeline(fn) {
      timeline = fn
    },
    offShareTimeline(fn) {
      assert.equal(fn, timeline)
      timeline = null
    },
    showShareMenu(o) {
      menus = o.menus
    },
  }
  const card = () => ({ title: 'a', query: 'b=1', templateId: 't', desc: 'd' })
  const off = runtime('wechat', { wx })('share').shareMenu(card, { timeline: true })
  assert.deepEqual(menus, ['shareAppMessage', 'shareTimeline'])
  assert.equal(timeline().query, 'b=1')
  assert(!('templateId' in app()))
  off()
  off()
  assert(!app && !timeline)
  const tt = {
    ...wx,
    shareAppMessage(o) {
      request = o
      o.success()
    },
  }
  const share = runtime('douyin', { tt })('share')
  const release = share.shareMenu(card)
  assert.equal(app().templateId, 't')
  assert.equal(await share.share({ ...card(), invite: true }), 'confirmed')
  assert.equal(request.channel, 'invite')
  release()
  assert(!app)
  assert.equal(runtime()('share').shareMenu(card), undefined)
})
test('rank serializes writes, retries failed best and logs in before native UI', async () => {
  const calls = []
  const tt = {
    getSystemInfoSync: () => ({ SDKVersion: '3.5.0' }),
    setImRankData(o) {
      calls.push(o.value)
      if (calls.length === 1) o.fail(Error('offline'))
      else o.success()
    },
    login(o) {
      calls.push('login')
      o.success()
    },
    getImRankList(o) {
      calls.push(o.relationType + o.suffix)
      o.success()
    },
  }
  const board = runtime('douyin', { tt })('rank').createFriendRank('test', 'Total', {
    relation: 'all',
    suffix: 'm',
  })
  await assert.rejects(board.submitBest(3), /offline/)
  assert.deepEqual(await Promise.all([board.submitBest(3), board.submitBest(2), board.submitBest(4)]), [
    true,
    false,
    true,
  ])
  await board.show()
  assert.deepEqual(calls, ['3', '3', '4', 'login', 'allm'])
  assert(!board.hide())
  tt.getSystemInfoSync = () => ({ SDKVersion: '3.4.9' })
  await assert.rejects(board.submitBest(5), /3.5/)
})
test('release example | new records serialize and ignore lower or repeated scores', async () => {
  const writes = []
  const first = deferred()
  const wx = {
    getOpenDataContext: () => ({ postMessage() {} }),
    setUserCloudStorage({ KVDataList, success }) {
      writes.push(JSON.parse(KVDataList[0].value).wxgame.score)
      if (writes.length === 1) first.promise.then(success)
      else success()
    },
  }
  const { onNewRecord } = runtime('wechat', { wx })('examples/release')
  const pending = Promise.all([onNewRecord(100, false), onNewRecord(200, false)])
  await new Promise((resolve) => setImmediate(resolve))
  const beforeFirstCompleted = writes.slice()
  first.resolve()
  await pending
  assert.deepEqual(beforeFirstCompleted, [100])
  await onNewRecord(200, false)
  await onNewRecord(150, false)
  assert.deepEqual(writes, [100, 200])
})
test('release example | player boards isolate scores and reuse the selected season for display', async () => {
  const writes = [],
    shown = []
  const wx = {
    getOpenDataContext: () => ({ postMessage: ({ key }) => shown.push(key) }),
    setUserCloudStorage({ KVDataList: [item], success, fail }) {
      writes.push([item.key, JSON.parse(item.value).wxgame.score])
      if (writes.length === 1) fail(Error('offline'))
      else success()
    },
  }
  const use = runtime('wechat', { wx })
  const { createFriendRank, maxRankScore } = use('rank')
  const { onNewRecord, showFriends } = use('examples/release')
  const player = createFriendRank('spring')
  await assert.rejects(onNewRecord(90, false, player), /offline/)
  await onNewRecord(90, false, player)
  await showFriends(player)
  await onNewRecord(80, false, player)
  await onNewRecord(10, false, createFriendRank('spring'))
  await onNewRecord(maxRankScore + 1, false, createFriendRank('summer'))
  assert.deepEqual(shown, ['spring'])
  assert.deepEqual(writes, [
    ['spring', 90],
    ['spring', 90],
    ['spring', 10],
    ['summer', maxRankScore],
  ])
})
test('WeChat hide cancels authorization, paging stays inside domain, late results are ignored', async () => {
  let auth, receive, request, identity
  const frames = []
  const wx = {
    authorize(o) {
      auth = o
    },
    getOpenDataContext: () => ({ postMessage: (m) => receive(m) }),
    onMessage(fn) {
      receive = fn
    },
    getFriendCloudStorage(o) {
      request = o
    },
    getUserInfo(o) {
      assert.equal(o.openIdList[0], 'selfOpenId')
      identity = o
    },
  }
  const context = { module: {} }
  vm.runInNewContext(read(pkg + '/adapters/wechat/rank/bind.js'), context)
  context.module.exports(wx, 1, (f) => frames.push(f))
  const board = runtime('wechat', { wx })('rank').createFriendRank('x')
  const old = board.show()
  board.hide()
  auth.success()
  await old
  assert(!request)
  const show = board.show()
  auth.success()
  await show
  const data = [2, 8].map((score) => ({
    openid: String(score),
    avatarUrl: 'pic',
    KVDataList: [{ key: 'x', value: JSON.stringify({ wxgame: { score } }) }],
  }))
  request.success({ data })
  identity.success({ data: [{ openId: '2' }] })
  assert.equal(frames.at(-1).self.rank, 2)
  board.page(1)
  const { rows, pages, page } = frames.at(-1)
  assert.deepEqual([rows[0].isSelf, rows[0].avatarUrl, pages, page], [true, 'pic', 2, 1])
  board.hide()
  request.success({ data })
  assert.equal(frames.at(-1).state, 'hidden')
})
test('legacy import only on pristine slots, no repeated commits, corrupt data protected', () => {
  const store = memory()
  let writes = 0
  const { slot } = runtime()('storage').createStorage('x', {
    ...store,
    set(k, v) {
      writes++
      store.set(k, v)
    },
  })
  const schema = { version: 1, valid: Number.isInteger, legacy: { key: 'save', decode: JSON.parse } }
  store.set('save', 'false')
  const score = slot('a', schema)
  assert.throws(() => score.read(), /legacy/)
  assert.equal(writes, 0)
  store.set('save', '8')
  assert.equal(score.read().value, 8)
  score.write(8)
  assert.equal(writes, 2)
  assert.equal(store.get('save'), '8')
  store.set('tenon:x:a', '?')
  assert.throws(() => score.read(), /corrupt/)
})
test('storage | direct writes validate the old format before touching any key', () => {
  const db = memory()
  const key = 'tenon:app:score'
  const storage = runtime()('storage').createStorage('app', db)
  const schema = {
    version: 2,
    valid: (value) => Number.isSafeInteger(value?.best) && value.best >= 0,
    migrate: { 1: (value) => ({ best: value }) },
    legacy: { key: 'old', decode: (raw) => ({ best: JSON.parse(raw) }) },
  }
  const slot = storage.slot('score', schema)
  const unchanged = (pattern, target = slot) => {
    const before = [...db.map]
    assert.throws(() => target.write({ best: 9 }), pattern)
    assert.deepEqual([...db.map], before)
  }
  db.set('old', 'false')
  unchanged(/legacy/)
  db.set(key, '{"version":1,"value":-1}')
  unchanged(/migration/)
  db.set(key, '{"version":1,"value":7}')
  unchanged(/missing migration/, storage.slot('score', { ...schema, migrate: {} }))
  slot.write({ best: 9 })
  assert.deepEqual(slot.read().value, { best: 9 })
  assert.equal(db.get(key + ':backup'), '{"version":1,"value":7}')
  assert.equal(db.get('old'), 'false')
})
test('warmup adapts concurrency, ducking preserves settings, haptics throttle', async () => {
  const first = deferred(),
    second = deferred(),
    loaded = []
  let constrained = false
  const pending = runtime()('asset').preload(
    [1, 2, 3, 4],
    async (n) => {
      loaded.push(n)
      if (n === 1) await first.promise
      if (n === 2) await second.promise
      if (n === 3) throw Error()
    },
    2,
    () => constrained,
  )
  constrained = true
  first.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(loaded, [1, 2])
  second.resolve()
  assert.deepEqual(await pending, [3])
  const music = {},
    effects = {
      playOneShot(clip, gain) {
        this.gain = gain
      },
    }
  const audio = runtime()('audio').createAudio(music, effects, { music: 0.6 }, () => () => {})
  audio.duck(0.5)
  assert.equal(music.volume, 0.3)
  assert.equal(audio.settings.music, 0.6)
  assert(audio.oneShot({}, 0.25))
  assert.equal(effects.gain, 0.25)
  const resume = audio.holdForAd()
  assert(!audio.oneShot({}))
  resume()
  audio.dispose()
  let time = 0
  const pulse = runtime('web', { navigator: { vibrate: () => true } })('device').createHaptics(85, () => time)
  assert(await pulse())
  assert(!(await pulse()))
  time += 85
  assert(await pulse())
})
test('frame windows, interaction boost, engine fallback, fixed histogram reset', () => {
  const game = {}
  const { FrameRate, applyFrameRate } = runtime('wechat', {
    cc: { game },
    wx: {
      setPreferredFramesPerSecond() {
        throw Error()
      },
    },
  })('performance')
  const rate = new FrameRate()
  applyFrameRate(rate.resume('eco'))
  assert.equal(game.frameRate, 30)
  assert.equal(rate.resume('auto'), 60)
  for (let i = 0; i < 72; i++) assert.equal(rate.step(0.04, false), 60)
  assert.equal(rate.step(0.04, false), 30)
  assert(rate.reducedEffects)
  assert.equal(rate.interact(), 60)
  assert.equal(rate.step(0.04, true), 60)
  assert.equal(rate.resume('smooth'), 60)
  const stats = runtime()('metrics').frameStats()
  for (let i = 0; i < 99; i++) stats.sample(16, 2, 10)
  stats.sample(1000, 2, 20)
  assert.deepEqual(
    { ...stats.read(), fps: 0 },
    { count: 100, slow: 1, worst: 1000, p95: 16, p99: 16, fps: 0, drawCalls: 2, peakTextureBytes: 20 },
  )
  stats.reset()
  assert.equal(stats.read().count, 0)
})
test('page cache and cleanup, absolute margins, backdrop and input invalidation', () => {
  let destroyed = 0,
    clean = 0,
    refresh,
    width = 320,
    changes = 0
  const cc = {
    instantiate: () => ({
      isValid: true,
      getChildByPath: () => null,
      removeFromParent() {},
      destroy() {
        destroyed++
        this.isValid = false
      },
    }),
    view: {
      on(_, fn) {
        refresh = fn
      },
      off() {},
      getVisibleSize: () => ({ width: 320, height: 640 }),
      getFrameSize: () => ({ width, height: 640 }),
    },
    game: { on() {}, off() {} },
    Game: {},
    sys: {},
  }
  const use = runtime('web', { cc })
  const { createPages, requireNode } = use('pages')
  let attachments = 0
  const pages = createPages({
      addChild(node) {
        attachments++
        node.parent = this
      },
    }),
    prefab = {}
  const first = pages.mount(
    prefab,
    () => () => {
      clean++
    },
    true,
  )
  assert.equal(
    pages.mount(prefab, () => {}, true),
    first,
  )
  assert.equal(attachments, 1)
  assert.throws(() => requireNode(first, 'missing'), /missing/)
  pages.dispose()
  assert.deepEqual([clean, destroyed], [1, 1])
  const { bindViewport, pageMargins, fitBackdrop } = use('viewport')
  const node = {
    isValid: true,
    position: { x: 0, y: 5, z: 0 },
    getComponent: () => null,
    setPosition(x, y) {
      this.position = { x, y, z: 0 }
    },
    setScale(x) {
      this.scale = { x }
    },
  }
  const move = pageMargins([node], [], 20)
  move(300)
  move(300)
  assert.equal(node.position.y, 25)
  move(0)
  assert.equal(node.position.y, 5)
  const design = { width: 320, height: 640 }
  const stop = bindViewport(node, design, undefined, () => changes++)
  refresh()
  width = 640
  refresh()
  stop()
  assert.equal(changes, 1)
  fitBackdrop(node, node, design)
  assert.equal(node.position.y, 0)
})

test('Creator visibility observes engine events only and releases both listeners', () => {
  const hooks = new Map(),
    events = []
  const cc = {
    game: {
      on: (key, fn) => hooks.set(key, fn),
      off: (key, fn) => {
        if (hooks.get(key) === fn) hooks.delete(key)
      },
    },
    Game: { EVENT_SHOW: 'show', EVENT_HIDE: 'hide' },
  }
  const off = runtime('web', { cc })('lifecycle').onGameVisibility((flag) => events.push(flag))
  hooks.get('hide')()
  hooks.get('show')()
  off()
  off()
  assert.deepEqual(events, [false, true])
  assert.equal(hooks.size, 0)
})
test('switch native list without losing the best score, propagate authorization denial', async () => {
  const calls = []
  const tt = {
    login: (o) => o.success(),
    getImRankList: (o) => {
      calls.push(o.relationType)
      o.success()
    },
    setImRankData: (o) => {
      calls.push(o.value)
      o.success()
    },
  }
  const api = runtime('douyin', { tt })('rank'),
    board = api.createFriendRank('test')
  await board.submitBest(api.maxRankScore)
  await board.show('all')
  await board.show()
  assert.equal(await board.submitBest(1), false)
  assert.deepEqual(calls, ['2147483646', 'all', 'friend'])
  const wx = { authorize: (o) => o.fail({ errMsg: 'authorize:fail auth deny' }), getOpenDataContext() {} }
  await assert.rejects(runtime('wechat', { wx })('rank').createFriendRank('x').show(), /denied/)
})
test('custom build archive checks private files and excludes maps', async (t) => {
  const { archive } = await import('../tools/pack.mjs')
  const { unzipSync } = await import('fflate')
  const { temp } = await import('./helpers.mjs')
  const fs = await import('node:fs')
  const root = temp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.throws(() => archive(root), /Empty/)
  fs.writeFileSync(root + '/game.js', 'game')
  fs.writeFileSync(root + '/game.js.map', 'map')
  const zip = archive(root)
  assert.deepEqual(zip, archive(root))
  assert.deepEqual(Object.keys(unzipSync(zip)), ['game.js'])
  fs.writeFileSync(root + '/project.private.config.json', '{}')
  assert.throws(() => archive(root), /Private/)
})
