import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'
import { read, pkg } from '../tools/files.mjs'
import vm from 'node:vm'
import { save } from '../examples/cloud-save.cjs'
import { exchange as wechatSession } from '../adapters/wechat/login/session.cjs'
import { exchange as douyinSession } from '../adapters/douyin/login/session.cjs'

test('server | exchange one-use codes, separate guests and discard secrets', async () => {
  const config = { appid: 'example', secret: 'server-only' }
  for (const exchange of [wechatSession, douyinSession]) {
    const wx = exchange === wechatSession
    let sent
    const identity = await exchange(config, { code: 'a & b', secret: 'spoof' }, async (url, options) => {
      sent = url
      assert.equal(options.redirect, 'error')
      return { ok: true, json: async () => ({ error: 0, openid: 'player', session_key: 'private' }) }
    })
    assert.equal(sent.hostname, wx ? 'api.weixin.qq.com' : 'minigame.zijieapi.com')
    assert.equal(sent.searchParams.get(wx ? 'js_code' : 'code'), 'a & b')
    assert.equal(sent.searchParams.get('secret'), config.secret)
    assert.deepEqual(identity, { id: 'player', anonymous: false })
    await assert.rejects(
      exchange(config, { code: 'bad' }, async () => ({ ok: true, json: async () => ({ errcode: 40018 }) })),
      /exchange failed/,
    )
    await assert.rejects(
      exchange(config, { code: 'bad' }, async (url) => {
        throw Error(url)
      }),
      { message: 'Login exchange failed' },
    )
  }
  const guest = await douyinSession(config, { anonymousCode: 'anon' }, async (url) => {
    assert.equal(url.searchParams.get('anonymous_code'), 'anon')
    return { ok: true, json: async () => ({ error: 0, anonymous_openid: 'guest' }) }
  })
  assert.deepEqual(guest, { id: 'guest', anonymous: true })
})

test('cloud server example | foreign owner, first write race, revision and size', async () => {
  const rows = new Map()
  const pool = {
    async execute(sql, args) {
      const operation = sql.split(' ')[0]
      const [owner, key] = operation === 'UPDATE' ? args.slice(1) : args
      const id = JSON.stringify([owner, key])
      const current = rows.get(id)
      if (operation === 'SELECT') return [current ? [current] : []]
      if (operation === 'INSERT') {
        if (current) throw Object.assign(Error(), { code: 'ER_DUP_ENTRY' })
        rows.set(id, { revision: 1, body: args[2] })
        return [{}]
      }
      assert.equal(operation, 'UPDATE')
      if (current?.revision !== args[3]) return [{ affectedRows: 0 }]
      rows.set(id, { revision: current.revision + 1, body: args[0] })
      return [{ affectedRows: 1 }]
    },
  }
  const read = { op: 'read', key: 'a' }
  const write = { ...read, op: 'write', revision: 0, value: { score: 42 } }
  await assert.rejects(save(pool, '', read), /Unauthorized/)
  await assert.rejects(save(pool, 'A', { ...write, value: 'a'.repeat(65536) }), /payload/)
  const user = runtime('wechat', {
    wx: {
      cloud: {
        init() {},
        callFunction(o) {
          save(pool, 'A', o.data).then((result) => o.success({ result }), o.fail)
        },
      },
    },
  })('cloud')
  const slot = user.createCloudSave({ env: 'dev', service: 'save' }, (v) => Number.isInteger(v?.score))
  assert.equal((await slot.write('a', write.value, 0)).revision, 1)
  await assert.rejects(slot.write('a', write.value, 0), /conflict/)
  assert.equal((await save(pool, 'B', { ...read, owner: 'A' })).revision, 0)
  await slot.write('a', { score: 77 }, 1)
  await assert.rejects(slot.write('a', write.value, 1), /conflict/)
  assert.equal((await slot.read('a')).value.score, 77)
})

const design = { width: 750, height: 1334 }
test('viewport | safe areas, stale rotation bounds, capsules and margins', () => {
  const { fitSurface: fit, edgeOffset } = runtime()('viewport')
  const orig = fit(design, 750, 1334)
  assert.deepEqual([orig.x, orig.y, orig.scale], [-375, 667, 1])
  for (const bad of [0, -1, NaN, Infinity]) assert.equal(fit(design, 750, bad), null)
  assert.throws(() => fit({ ...design, width: 0 }, 100, 100))
  const host = {
    windowWidth: 375,
    windowHeight: 812,
    safeArea: { top: 44, right: 375, left: 0, bottom: 778 },
    capsuleBottom: 82,
  }
  const v = fit(design, 750, 1624, { x: 0, y: 68, width: 750, height: 1468 }, host)
  assert.deepEqual([v.scale, v.top, v.bottom, v.pending], [1, 172, 1556, false])
  assert.equal(fit({ ...design, avoidCapsule: false }, 750, 1624, undefined, host).top, 88)
  for (const bad of [0, -1, NaN, Infinity, 811]) {
    const fallback = fit(design, 750, 1624, undefined, { ...host, capsuleBottom: bad })
    assert.equal(fallback.pending, true)
    assert.equal(fallback.top, 176)
  }
  const stale = fit(
    design,
    1024,
    768,
    { x: 50, y: 50, width: 0, height: 0 },
    { windowWidth: 1024, windowHeight: 768, safeArea: { left: 0, top: 24, right: 768, bottom: 1004 } },
  )
  assert.deepEqual([stale.left, stale.right, stale.top, stale.bottom], [0, 1024, 0, 768])
  for (const [width, height] of [
    [375, 812],
    [1024, 768],
    [768, 1024],
    [360, 880],
    [690, 768],
    [320, 568],
  ]) {
    const f = fit(design, width, height, { x: 7, y: 20, width: width - 13, height: height - 54 })
    assert(Math.abs(f.x + 375 * f.scale - 0.5) < 1e-6)
    assert(Math.abs(f.y - 667 * f.scale + 7) < 1e-6)
    assert(750 * f.scale <= width - 13 + 1e-6 && 1334 * f.scale <= height - 54 + 1e-6)
    assert(edgeOffset(f.extra, 68) <= Math.max(0, f.extra / 2))
  }
  assert.equal(edgeOffset(100, 36), 12)
  assert.equal(edgeOffset(600, 36), 36)
  assert.equal(fit({ width: 1600, height: 900 }, 800, 450).scale, 0.5)
})
for (const target of ['wechat', 'douyin']) {
  const wx = target === 'wechat'
  const useHost = (host, env = {}) => runtime(target, { [wx ? 'wx' : 'tt']: host, ...env })
  test(target + ' | entry, login, update and explicit analytics', async () => {
    let show,
      reported,
      check,
      ready,
      failed,
      applied = 0,
      subscriptions = 0
    const host = {
      getLaunchOptionsSync: () => ({ scene: 1, query: { invite: 'A' } }),
      onShow(fn) {
        show = fn
      },
      login(o) {
        if (!wx) assert.equal(o.force, false)
        o.success(wx ? { code: 'one' } : { anonymousCode: 'two' })
      },
      [wx ? 'reportEvent' : 'reportAnalytics'](...args) {
        reported = args
      },
      getUpdateManager() {
        subscriptions++
        return {
          onCheckForUpdate: (fn) => (check = fn),
          onUpdateReady: (fn) => (ready = fn),
          onUpdateFailed: (fn) => (failed = fn),
          applyUpdate: () => applied++,
        }
      },
    }
    const use = useHost(host)
    const { launchOptions, currentEntry, onEntry } = use('launch')
    const values = []
    const off = onEntry((v) => values.push(v.query.invite))
    show({ query: { invite: 'B' } })
    off()
    show({ scene: 2, query: { invite: 'C' } })
    assert.deepEqual(values, ['A', 'B'])
    assert.equal(launchOptions().scene, 1)
    assert.equal(currentEntry().query.invite, 'C')
    assert.equal(use('platform').platform.supports('login'), true)
    const auth = await use('login').login()
    assert.equal(wx ? auth.code : auth.anonymousCode, wx ? 'one' : 'two')
    host.login = (o) => o.success({})
    await assert.rejects(use('login').login(), /Missing/)
    const { reportEvent } = use('analytics')
    assert(reportEvent('finish', { score: 10 }))
    assert.deepEqual(reported, ['finish', { score: 10 }])
    assert.equal(reportEvent('invalid', { score: NaN }), false)
    const { onUpdate, applyUpdate } = use('update')
    const states = []
    const stop = onUpdate((s) => states.push(s))
    assert.equal(applyUpdate(), false)
    check({ hasUpdate: true })
    failed()
    ready()
    assert.equal(applied, 0)
    assert(applyUpdate())
    assert.equal(applied, 1)
    stop()
    onUpdate((s) => assert.equal(s, 'ready'))()
    assert.equal(subscriptions, 1)
    assert.deepEqual(states, ['checking', 'downloading', 'failed', 'ready'])
  })
  test(target + ' | device, resize, vibration and scene disposal', async () => {
    const callbacks = new Map()
    const listen = {
      on: (name, fn) => callbacks.set(name, fn),
      off: (name, fn) => {
        assert.equal(fn, callbacks.get(name))
        callbacks.delete(name)
      },
    }
    let bottom = 0,
      pulses = 0
    const host = {
      getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, system: 'test' }),
      [wx ? 'getMenuButtonBoundingClientRect' : 'getMenuButtonLayout']: () => ({ bottom }),
      onWindowResize: (fn) => listen.on('resize', fn),
      offWindowResize: (fn) => listen.off('resize', fn),
      vibrateShort(o) {
        pulses++
        assert.equal(o.type, 'medium')
        o.success()
      },
      vibrateLong(o) {
        o.fail(Error('declined'))
      },
    }
    const cc = {
      game: listen,
      Game: { EVENT_SHOW: 'show' },
      sys: {
        getSafeAreaRect() {
          throw Error()
        },
      },
      view: {
        ...listen,
        getVisibleSize: () => ({ width: 750, height: 1624 }),
        getFrameSize: () => ({ width: 375, height: 812 }),
      },
    }
    const use = useHost(host, { cc })
    assert.equal(use('device').deviceInfo().system, 'test')
    assert(await use('device').vibrate('medium'))
    assert.equal(await use('device').vibrate('long'), false)
    assert.equal(pulses, 1)
    let v
    const off = use('viewport').bindViewport(
      {
        position: { z: 7 },
        setScale() {},
        setPosition(x, y, z) {
          assert.equal(z, 7)
        },
      },
      design,
      (layout) => (v = layout),
    )
    assert(v.pending)
    bottom = 82
    callbacks.get('resize')()
    assert.equal(v.top, 172)
    bottom = 90
    callbacks.get('show')()
    assert.equal(v.top, 188)
    off()
    off()
    assert.equal(callbacks.size, 0)
  })
  test(target + ' | cloud reads, confirmed writes, conflicts and schema checks', async () => {
    const saved = { revision: 2, value: 4 }
    let response = { revision: 0 },
      record
    const host = wx
      ? {
          cloud: {
            init(o) {
              assert.equal(o.env, 'test')
            },
            callFunction(o) {
              record = o.data
              assert.equal(o.name, 'saves')
              o.success({ result: response })
            },
          },
        }
      : {
          createCloud(config) {
            assert.deepEqual(config, { envID: 'test', serviceID: 'saves' })
            return {
              callContainer(o) {
                record = o.init.body
                assert.equal(o.path, '/save')
                assert.equal(o.init.method, 'POST')
                o.success({ statusCode: 200, data: response })
              },
            }
          },
        }
    const slot = useHost(host)('cloud').createCloudSave(
      { env: 'test', service: 'saves' },
      Number.isSafeInteger,
    )
    assert.equal((await slot.read('a')).found, false)
    response = saved
    assert.equal((await slot.write('a', 4, 1)).value, 4)
    assert.deepEqual(record, { key: 'a', op: 'write', revision: 1, value: 4 })
    await assert.rejects(slot.write('a', 4, 2), /Unconfirmed/)
    response = { conflict: true }
    await assert.rejects(slot.write('a', 2, 0), /conflict/)
    response = { revision: 1, value: 'bad' }
    await assert.rejects(slot.read('a'), /Invalid/)
    await assert.rejects(slot.write('a', null, 1), /Invalid/)
  })
  test(target + ' | friend scores and display stay on the selected host', async () => {
    let message, score
    const host = wx
      ? {
          setUserCloudStorage(o) {
            score = JSON.parse(o.KVDataList[0].value).wxgame.score
            o.success()
          },
          authorize(o) {
            assert.equal(o.scope, 'scope.WxFriendInteraction')
            o.success()
          },
          getOpenDataContext: () => ({ postMessage: (m) => (message = m) }),
        }
      : {
          login(o) {
            o.success({ code: 'ok' })
          },
          setImRankData(o) {
            score = Number(o.value)
            assert.equal(o.zoneId, 'high')
            o.success()
          },
          getImRankList(o) {
            message = o
            o.success()
          },
        }
    const board = useHost(host)('rank').createFriendRank('high', 'High')
    await assert.rejects(board.submit(-1))
    await board.submit(200)
    await board.show()
    assert.equal(score, 200)
    assert.equal(wx ? message.key : message.zoneId, 'high')
    assert.equal(wx ? message.type : message.relationType, wx ? 'tenon-rank' : 'friend')
    if (wx) {
      message = undefined
      host.authorize = (o) => o.fail(Error('denied'))
      await assert.rejects(board.show(), /denied/)
      assert.equal(message, undefined)
    }
  })
  test(target + ' | template/banner cleanup and exclusive fullscreen ads', async () => {
    let ad,
      closed,
      destroyed = 0,
      hidden = 0
    const host = {
      [wx ? 'createCustomAd' : 'createBannerAd'](o) {
        assert.equal(o.style.width, 320)
        return { show: async () => {}, hide: () => hidden++, destroy: () => destroyed++ }
      },
      createInterstitialAd(o) {
        assert.equal(o.adUnitId, 'between')
        ad = {
          onClose(fn) {
            closed = fn
          },
          onError() {},
          async load() {},
          async show() {
            ad.shown = true
          },
          destroy() {
            destroyed++
          },
        }
        return ad
      },
    }
    const use = useHost(host)
    const banner = use('banner').createBanner('home', { left: 0, top: 100, width: 320 })
    await banner.show()
    await banner.hide()
    banner.dispose()
    banner.dispose()
    assert.equal(hidden, 1)
    await assert.rejects(banner.show(), /disposed/)
    const scene = use('interstitial').createInterstitial('between')
    const result = scene.show()
    assert.equal((await use('ads').createAds({ a: 'one' }).showRewarded('a')).status, 'busy')
    assert.equal(await scene.show(), 'busy')
    assert(ad.shown)
    closed()
    assert.equal(await result, 'closed')
    const pending = scene.show()
    scene.dispose()
    assert.equal(await pending, 'disposed')
    assert.equal(destroyed, 3)
    assert.equal(await scene.show(), 'disposed')
  })
  test(target + ' | capture, replay share and listener release', async () => {
    const events = new Map()
    let sent,
      hidden = 0
    const manager = {
      on: (name, fn) => events.set(name, fn),
      off: (name) => events.delete(name),
      onStop: (fn) => events.set('stop', fn),
      offStop: () => events.delete('stop'),
      onError: (fn) => events.set('error', fn),
      offError: () => events.delete('error'),
      start(o) {
        assert.equal(o.duration, 12)
      },
      stop() {
        events.get('stop')(wx ? { duration: 11000 } : { videoPath: 'clip' })
      },
    }
    const host = wx
      ? {
          getGameRecorder: () => manager,
          createGameRecorderShareButton(o) {
            sent = o
            return {
              show() {},
              hide() {
                hidden++
              },
            }
          },
        }
      : {
          getGameRecorderManager: () => manager,
          shareAppMessage(o) {
            sent = o
            o.success()
          },
        }
    const { recordGame } = useHost(host)('recording')
    const session = recordGame(12)
    assert.throws(() => recordGame(), /busy/)
    const { clip } = await session.stop()
    assert.equal(events.size, 0)
    const result = await clip.share({ title: 'Clip', button: { left: 5, top: 10 } })
    assert.equal(result.status, wx ? 'button' : 'confirmed')
    result.hide()
    if (wx) {
      assert.equal(hidden, 1)
      assert.deepEqual(sent.share.timeRange, [[0, 11000]])
    } else {
      assert.equal(sent.channel, 'video')
      assert.equal(sent.extra.videoPath, 'clip')
    }
    const another = recordGame(12)
    events.get('error')(Error('refused'))
    assert.match((await another.done).error.message, /refused/)
    assert.equal(events.size, 0)
  })
}
test('sidebar | capture before scene boot, re-entry only after host event', async () => {
  const events = []
  const tt = {
    onShow: (fn) => events.push(fn),
    getLaunchOptionsSync: () => ({}),
    checkScene(o) {
      assert.equal(o.scene, 'sidebar')
      o.success({ isExist: true })
    },
    navigateToScene(o) {
      assert.equal(o.scene, 'sidebar')
      o.success()
    },
  }
  const globalThis = {}
  vm.runInNewContext(read(pkg + '/adapters/douyin/launch/early.js'), { globalThis, tt })
  events[0]({ launch_from: 'homepage', location: 'sidebar_card' })
  const use = runtime('douyin', { tt, globalThis })
  const api = use('sidebar')
  assert(api.fromSidebar())
  assert.equal(events.length, 1)
  events.forEach((fn) => fn({}))
  assert(await api.hasSidebar())
  await api.openSidebar()
  assert.equal(api.fromSidebar(), false)
  assert.equal(await runtime('wechat')('sidebar').hasSidebar(), false)
})
test('open data domain | draw sorted scores and ignore stale responses', () => {
  const requests = [],
    text = []
  let send
  const ctx = { fillText: (s) => text.push(s), clearRect: () => (text.length = 0) }
  const wx = {
    onMessage: (fn) => (send = fn),
    getSharedCanvas: () => ({ width: 600, height: 800, getContext: () => ctx }),
    getFriendCloudStorage: (o) => requests.push(o),
  }
  vm.runInNewContext(
    read(pkg + '/adapters/wechat/rank/bind.js') + '\n' + read(pkg + '/adapters/wechat/rank/open.js'),
    { wx },
  )
  send({ type: 'tenon-rank', key: 'a' })
  send({ type: 'tenon-rank', key: 'b', title: 'Rank' })
  requests[1].success({
    data: [1, 3].map((score) => ({
      nickname: 'n' + score,
      KVDataList: [{ key: 'b', value: JSON.stringify({ wxgame: { score } }) }],
    })),
  })
  requests[0].fail()
  assert.deepEqual(text, ['Rank', '1. n3', '3', '2. n1', '1'])
})
test('web | capabilities degrade honestly, timeouts clean up', async () => {
  const use = runtime()
  assert.equal(use('analytics').reportEvent('no'), false)
  assert.equal(await use('device').vibrate(), false)
  await assert.rejects(use('login').login(), /unsupported/)
  await assert.rejects(use('sidebar').openSidebar(), /unsupported/)
  assert.equal(await use('interstitial').createInterstitial('a').show(), 'unavailable')
  assert.throws(() => use('recording').recordGame(), /unsupported/)
  await assert.rejects(
    use('bridge').invoke(() => {}, 1),
    /timeout/,
  )
})
