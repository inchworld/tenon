import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, memory, clock, deferred } from './runtime.mjs'

function video() {
  const close = new Set(),
    error = new Set()
  return {
    close,
    error,
    shown: 0,
    onClose: (f) => close.add(f),
    offClose: (f) => close.delete(f),
    onError: (f) => error.add(f),
    offError: (f) => error.delete(f),
    async load() {},
    async show() {
      this.shown++
    },
    async destroy() {
      this.destroyed = true
    },
  }
}
for (const target of ['web', 'wechat', 'douyin']) {
  test('I | ' + target + ' rewarded and share contracts', async () => {
    let ad,
      share,
      units = [],
      grants = 0
    const host = {
      createRewardedVideoAd(opts) {
        units.push(opts)
        return ad
      },
      shareAppMessage(data) {
        share = data
      },
    }
    const navigator = { share: async () => {} }
    const use = runtime(target, { wx: host, tt: host, navigator })
    const { createAds } = use('ads')
    const { platform } = use('platform')
    assert.equal(platform.target, target)
    assert.equal(platform.supports('rewarded'), target !== 'web')
    if (target === 'web')
      assert.equal((await createAds({ a: 'one' }).showRewarded('a')).status, 'unavailable')
    const c = clock()
    const options = { clock: c }
    if (target === 'web')
      options.driver = {
        supported: () => true,
        create: (id) => {
          units.push({ adUnitId: id })
          return ad
        },
        reset: (v) => v.destroy(),
      }
    const make = () => createAds({ a: 'one', b: 'two', bonus: 'three' }, options)
    const ads = make(),
      other = make()
    assert.equal((await ads.showRewarded('missing')).status, 'unavailable')
    ad = video()
    const first = ads.showRewarded('a')
    assert.equal((await other.showRewarded('b')).status, 'busy')
    const close = [...ad.close][0]
    close({ isEnded: true })
    await Promise.resolve()
    assert.equal(ad.shown, 1)
    close({ adUnitId: 'other', isEnded: true })
    close({ isEnded: true })
    close({ isEnded: false })
    const r = await first
    assert.equal(r.status, 'completed')
    assert.equal(r.placement, 'a')
    assert.equal(ad.close.size + ad.error.size + c.tasks.size, 0)
    ad = video()
    const second = ads.showRewarded('b')
    await Promise.resolve()
    close({ isEnded: true })
    ;[...ad.close][0]({ isEnded: false })
    const b = await second
    assert.notEqual(r.requestId, b.requestId)
    assert.equal(b.status, 'cancelled')
    assert.deepEqual(
      units.map((o) => o.adUnitId),
      ['one', 'two'],
    )
    if (target === 'wechat') assert.equal(units[0].multiton, true)
    for (const [mode, expected] of Object.entries({
      empty: 'cancelled',
      timeout: 'timeout',
      sync: 'error',
      reject: 'error',
      show: 'error',
      noFill: 'unavailable',
    })) {
      ad = video()
      if (mode === 'sync')
        ad.load = () => {
          throw Error('sync')
        }
      if (mode === 'reject')
        ad.load = async () => {
          throw Error('load')
        }
      if (mode === 'show')
        ad.show = async () => {
          throw Error('show')
        }
      const p = ads.showRewarded('a')
      const late = [...ad.close][0]
      await Promise.resolve()
      if (mode === 'empty') late()
      if (mode === 'timeout') c.run()
      if (mode === 'noFill') [...ad.error][0]({ errCode: 1004 })
      assert.equal((await p).status, expected, mode)
      late?.({ isEnded: true })
      assert.equal(ad.close.size + ad.error.size + c.tasks.size, 0)
    }
    let round = { eligible: true }
    const reward = use('examples/reward').rewardButton(
      ads,
      () => round,
      () => grants++,
    )
    ad = video()
    const p = reward()
    await Promise.resolve()
    round = { eligible: true }
    ;[...ad.close][0]({ isEnded: true })
    await p
    assert.equal(grants, 0)
    ad = video()
    const next = reward()
    await reward()
    const cb = [...ad.close][0]
    cb({ isEnded: true })
    cb({ isEnded: true })
    await next
    await reward()
    assert.equal(grants, 1)
    const load = deferred()
    ad = video()
    ad.load = () => load.promise
    const cancel = ads.showRewarded('a')
    ads.dispose()
    ads.dispose()
    load.resolve()
    assert.equal((await cancel).status, 'disposed')
    assert.equal((await ads.showRewarded('a')).status, 'disposed')
    assert.equal(ad.shown + ad.close.size + ad.error.size + c.tasks.size, 0)
    const send = () => use('share').share({ title: 'test' }, 5)
    if (target === 'web') {
      assert.equal(await send(), 'confirmed')
      navigator.share = async () => {
        throw { name: 'AbortError' }
      }
      assert.equal(await send(), 'cancelled')
      navigator.share = undefined
    } else {
      if (target === 'wechat') {
        assert.equal(await send(), 'requested')
        assert.equal(share.title, 'test')
      } else {
        const ok = send()
        share.success()
        share.cancel()
        assert.equal(await ok, 'confirmed')
        const no = send()
        share.cancel()
        assert.equal(await no, 'cancelled')
        const fail = send()
        share.fail({ errMsg: 'error' })
        assert.equal(await fail, 'error')
        assert.equal(await send(), 'unknown')
      }
      host.shareAppMessage = () => {
        throw Error('host')
      }
      assert.equal(await send(), 'error')
      delete host.shareAppMessage
    }
    assert.equal(await send(), 'unsupported')
    for (const status of ['requested', 'confirmed', 'unknown', 'cancelled', 'unsupported', 'error'])
      assert.equal(
        await use('share').share({ title: 'test' }, 5, (_, done) => {
          done(status)
          done('confirmed')
        }),
        status,
      )
  })
}
for (const target of ['wechat', 'douyin'])
  test(target + ' | lifecycle and persistent storage', () => {
    const db = memory(),
      listeners = new Set()
    const host = {
      getStorageSync: (k) => db.get(k) ?? '',
      setStorageSync: db.set,
      removeStorageSync: db.remove,
      onHide(fn) {
        listeners.add(fn)
        this.hide = fn
      },
      onShow(fn) {
        listeners.add(fn)
        this.show = fn
      },
      offHide: (fn) => listeners.delete(fn),
      offShow: (fn) => listeners.delete(fn),
    }
    const use = runtime(target, { tt: host, wx: host })
    assert(use('platform').platform.supports('storage'))
    const values = [],
      off = use('lifecycle').onForeground((v) => values.push(v))
    host.hide()
    host.hide()
    host.show()
    off()
    off()
    assert.equal(listeners.size, 0)
    assert.deepEqual(values, [true, false, true])
    const slot = () =>
      use('storage')
        .createStorage('game')
        .slot('v', { version: 1, valid: () => true })
    assert.equal(slot().read().found, false)
    slot().write(null)
    assert.equal(slot().read().value, null)
  })
test('I | shared instance cannot be reassigned until destroy resolves', async () => {
  for (const failure of ['unsupported', 'rejected', 'success']) {
    let instance = video()
    const gate = deferred()
    instance.destroy = failure === 'unsupported' ? undefined : () => gate.promise
    const use = runtime('douyin', { tt: { createRewardedVideoAd: () => instance } })
    const c = clock()
    const ads = use('ads').createAds({ a: '1', b: '2' }, { clock: c })
    const p = ads.showRewarded('a')
    await Promise.resolve()
    const late = [...instance.close][0]
    c.run()
    assert.equal((await p).status, 'timeout')
    assert.equal((await ads.showRewarded('b')).status, 'unavailable')
    if (failure === 'rejected') gate.reject(Error('reset'))
    else gate.resolve()
    await Promise.resolve()
    instance = video()
    const next = ads.showRewarded('b')
    await Promise.resolve()
    late({ isEnded: true })
    if (failure === 'success') [...instance.close][0]({ isEnded: false })
    assert.equal((await next).status, failure === 'success' ? 'cancelled' : 'unavailable')
  }
})
