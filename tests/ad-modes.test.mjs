import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, clock } from './runtime.mjs'

function setup(target, preview = true, allowed = true) {
  const calls = []
  let close
  const host = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: allowed ? 'develop' : 'release' } }),
    getEnvInfoSync: () => ({ microapp: { envType: allowed ? 'development' : 'production' } }),
    createRewardedVideoAd({ adUnitId }) {
      calls.push(adUnitId)
      return {
        onClose(fn) {
          close = fn
        },
        onError() {},
        async load() {},
        async show() {},
        async destroy() {},
      }
    },
  }
  const location = { hostname: allowed ? '127.0.0.1' : 'example.com' }
  const use = runtime(target, { location, wx: host, tt: host }, preview)
  return { use, calls, close: (event) => close(event), ...use('ads') }
}

for (const target of ['web', 'wechat', 'douyin']) {
  test(target + ' | disabled and blocked mock never request real ads or grant', async () => {
    for (const [preview, allowed, mode] of [
      [true, true, 'disabled'],
      [true, false, 'mock'],
      [false, true, 'mock'],
      [true, true, 'invalid'],
    ]) {
      const { createAds, calls } = setup(target, preview, allowed)
      const ads = createAds({ mode, units: { bonus: 'real-id' } })
      let shown = 0
      assert.equal(ads.isSupported(), false)
      assert.equal(ads.isSupported('bonus'), false)
      assert.equal((await ads.showRewarded('bonus', () => shown++)).status, 'unavailable')
      assert.deepEqual(calls, [])
      assert.equal(shown, 0)
      ads.dispose()
      assert.equal((await ads.showRewarded('bonus')).status, 'disposed')
    }
  })

  test(target + ' | mock with blank ID grants once, ignores repeated taps and expired rounds', async () => {
    const { use, calls } = setup(target)
    const { setupBonus } = use('examples/reward')
    let grants = 0,
      round = { eligible: true }
    const bonus = setupBonus(
      { mode: 'mock', units: { bonus: '' } },
      () => round,
      () => grants++,
    )
    assert.equal(bonus.available(), true)
    const late = bonus.click()
    round = { eligible: true }
    assert.equal(await late, 'completed')
    assert.equal(grants, 0)
    assert.deepEqual(await Promise.all([bonus.click(), bonus.click()]), ['completed', 'busy'])
    assert.equal(bonus.available(), false)
    assert.equal(await bonus.click(), 'unavailable')
    assert.equal(grants, 1)
    assert.deepEqual(calls, [])
    bonus.dispose()
  })

  test(target + ' | mock placements, outcomes, observer and cleanup', async () => {
    const { createAds, calls } = setup(target)
    const units = { bonus: '', hint: 'real-id' }
    const c = clock()
    const active = createAds({ mode: 'mock', units }, { clock: c })
    assert(active.isSupported() && active.isSupported('bonus'))
    for (const key of ['other', 'constructor', '__proto__']) {
      assert.equal(active.isSupported(key), false)
      assert.equal((await active.showRewarded(key)).status, 'unavailable')
    }
    const pending = active.showRewarded('hint')
    const other = createAds({ mode: 'mock', units })
    assert.equal((await other.showRewarded('bonus')).status, 'busy')
    active.dispose()
    assert.equal((await pending).status, 'disposed')
    assert.equal(c.tasks.size, 0)
    assert.equal((await other.showRewarded('bonus')).status, 'completed')
    other.dispose()
    for (const mockOutcome of ['completed', 'cancelled', 'unavailable', 'noFill']) {
      const ads = createAds({ mode: 'mock', units, mockOutcome })
      let shown = 0
      assert.equal(ads.isSupported('hint'), mockOutcome !== 'unavailable')
      const result = await ads.showRewarded('hint', () => shown++)
      assert.equal(result.status, mockOutcome === 'noFill' ? 'unavailable' : mockOutcome)
      assert.equal(result.placement, 'hint')
      assert.equal(shown, ['completed', 'cancelled'].includes(mockOutcome) ? 1 : 0)
      ads.dispose()
    }
    assert.deepEqual(calls, [])
  })
}

for (const target of ['wechat', 'douyin']) {
  test(target + ' | real mode requires platform completion, including in preview builds', async () => {
    const { createAds, calls, close } = setup(target)
    const empty = createAds({ mode: 'real', units: { hint: '  ' } })
    assert.equal(empty.isSupported(), false)
    assert.equal((await empty.showRewarded('hint')).status, 'unavailable')
    const ads = createAds(
      { mode: 'real', units: { hint: ' real-id ' }, mockOutcome: 'completed' },
      { showFirst: true },
    )
    assert.equal(ads.isSupported('hint'), true)
    for (const event of [undefined, { isEnded: false }, { isEnded: true }]) {
      const result = ads.showRewarded('hint')
      close(event)
      assert.equal((await result).status, event?.isEnded ? 'completed' : 'cancelled')
    }
    assert.deepEqual(calls, ['real-id', 'real-id', 'real-id'])
    ads.dispose()
  })
}

test('legacy named placements still work and injection cannot bypass disabled or blocked mock', async () => {
  const { createAds, calls, close } = setup('wechat', false)
  const legacy = createAds({ mode: 'mock', units: 'real-id' }, { showFirst: true })
  for (const placement of ['mode', 'units']) {
    const request = legacy.showRewarded(placement)
    close({ isEnded: true })
    assert.equal((await request).status, 'completed')
  }
  assert.deepEqual(calls, ['mock', 'real-id'])
  const driver = { supported: () => assert.fail('Unexpected driver access') }
  for (const mode of ['disabled', 'mock']) {
    const ads = createAds({ mode, units: { hint: 'id' } }, { driver })
    assert.equal(ads.isSupported('hint'), false)
    assert.equal((await ads.showRewarded('hint')).status, 'unavailable')
  }
})
