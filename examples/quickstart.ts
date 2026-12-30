import { Prefab, type AudioSource, type Node } from 'cc'

// @module ad-driver
import { type AdDriver } from '../modules/ad-driver/index'
export function canShow(driver: AdDriver) {
  return driver.supported()
}

// @module ads
import { createAds } from '../modules/ads/index'
export function setupReward(unitId: string) {
  const ads = createAds({ mode: 'real', units: { bonus: unitId } })
  return {
    async play() {
      const result = await ads.showRewarded('bonus')
      // 完播后还要由游戏检查当前局和领奖资格。
      return result.status === 'completed'
    },
    dispose: ads.dispose,
  }
}

// @module analytics
import { createAnalytics } from '../modules/analytics/index'
export function trackStart(consent: boolean) {
  const events = createAnalytics({ enabled: consent, events: { start: 'level_start' } })
  return events.track('start', { level: 1 })
}

// @module asset
import { createAssets } from '../modules/asset/index'
export async function loadPanel() {
  const assets = createAssets()
  try {
    const lease = await assets.acquire('ui/panel', Prefab)
    return { prefab: lease.value, dispose: () => assets.dispose() }
  } catch (error) {
    assets.dispose()
    throw error
  }
}

// @module audio
import { createAudio } from '../modules/audio/index'
export function setupSound(music: AudioSource, effects: AudioSource) {
  const sound = createAudio(music, effects)
  sound.setMuted(true)
  return sound // 场景退出时调用 sound.dispose()
}

// @module banner
import { createBanner } from '../modules/banner/index'
export async function showBanner(id: string) {
  const ad = createBanner(id, { left: 0, top: 0, width: 320 })
  try {
    await ad.show()
    return ad.dispose
  } catch (error) {
    ad.dispose()
    throw error
  }
}

// @module bridge
import { invoke } from '../modules/bridge/index'
export function readValue(read: (done: (value: string) => void) => void) {
  return invoke<string>(({ success }) => read(success), 3000)
}

// @module cloud
import { createCloudSave, type DatabaseConfig } from '../modules/cloud/index'
export async function readScore(config: DatabaseConfig) {
  const cloud = createCloudSave(config, (v): v is number => typeof v === 'number')
  return cloud.read('best')
}

// @module config
import { loadConfig } from '../modules/config/index'
export function readNames(load: () => Promise<unknown>) {
  return loadConfig(load, (v): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string'))
}

// @module core
import { createScope } from '../modules/core/index'
export function scheduleOnce(run: () => void) {
  const scope = createScope()
  scope.after(500, run)
  return scope.dispose
}

// @module device
import { deviceInfo, onWindowResize } from '../modules/device/index'
export function watchSize() {
  return onWindowResize(() => console.log(deviceInfo()))
}

// @module diagnostics
import { createDiagnostics } from '../modules/diagnostics/index'
export function recentFailures() {
  const log = createDiagnostics({ capacity: 10 })
  log.record('assets', 'timeout')
  return log.read()
}

// @module environment
import { isPreview, previewBuild } from '../modules/environment/index'
export function previewState() {
  return { build: previewBuild, allowed: isPreview() }
}

// @module experiments
import { experimentGroup } from '../modules/experiments/index'
export function chooseTheme(player: string) {
  return experimentGroup('theme', player, [
    { name: 'blue', weight: 1 },
    { name: 'green', weight: 1 },
  ])
}

// @module fullscreen
import { claimFullscreen } from '../modules/fullscreen/index'
export async function exclusive(show: () => Promise<void>) {
  const release = claimFullscreen()
  if (!release) return
  try {
    await show()
  } finally {
    release()
  }
}

// @module interstitial
import { createInterstitial } from '../modules/interstitial/index'
export async function showOnce(id: string) {
  const ad = createInterstitial(id)
  try {
    return await ad.show()
  } finally {
    ad.dispose()
  }
}

// @module launch
import { currentEntry, onEntry } from '../modules/launch/index'
export function watchEntry() {
  console.log(currentEntry().query)
  return onEntry((entry) => console.log(entry.query))
}

// @module lifecycle
import { onForeground } from '../modules/lifecycle/index'
export function watchVisibility(pause: (paused: boolean) => void) {
  return onForeground((shown) => pause(!shown)) // 退出时调用返回的注销函数
}

// @module login
import { login } from '../modules/login/index'
export async function authenticate(exchange: (code: string) => Promise<void>) {
  const credentials = await login()
  if (credentials.code) await exchange(credentials.code)
}

// @module metrics
import { frameStats } from '../modules/metrics/index'
export function measureFrame(ms: number) {
  const stats = frameStats(60)
  stats.sample(ms)
  return stats.read()
}

// @module pages
import { createPages } from '../modules/pages/index'
export function mountPage(parent: Node, prefab: Prefab) {
  const pages = createPages(parent, 2)
  pages.mount(prefab, (node) => {
    node.active = true
  })
  return pages.dispose
}

// @module performance
import { applyFrameRate } from '../modules/performance/index'
export function lowPower() {
  return applyFrameRate(30)
}

// @module platform
import { platform } from '../modules/platform/index'
export function canLogin() {
  return platform.supports('login')
}

// @module pool
import { createPool } from '../modules/pool/index'
export function pointPool() {
  const pool = createPool({
    capacity: 10,
    create: () => ({ x: 0 }),
    reset: (p) => {
      p.x = 0
    },
    destroy: () => {},
  })
  pool.prewarm(3)
  return pool // 用完 release，退出时 dispose
}

// @module prefab-pool
import { createPrefabPool } from '../modules/prefab-pool/index'
export function panels(load: () => Promise<{ value: Prefab; release(): void }>) {
  return createPrefabPool({
    load,
    capacity: 4,
    reset: (node) => {
      node.active = false
    },
  })
}

// @module preview
import { previewAd } from '../modules/preview/index'
export function canMock() {
  return previewAd('completed')?.supported() ?? false
}

// @module quality
import { createQuality } from '../modules/quality/index'
export function budget() {
  const quality = createQuality()
  try {
    return quality.budget
  } finally {
    quality.dispose()
  }
}

// @module rank
import { createFriendRank } from '../modules/rank/index'
export async function submitScore(score: number) {
  const board = createFriendRank('best', '最高分')
  return board.submit(score)
}

// @module recording
import { recordGame } from '../modules/recording/index'
export function startRecording() {
  const session = recordGame(30)
  return session // 提前结束调用 stop()，从 done 获取结果
}

// @module save
import { createGameSave } from '../modules/save/index'
export async function openProgress() {
  const save = createGameSave({ gameId: 'demo', defaults: { coins: 0 } })
  await save.load()
  return {
    addCoins(amount: number) {
      save.update({ coins: save.get('coins') + amount })
      save.flush() // 写入失败只重试 flush，避免重复加金币
    },
    save,
    dispose: save.dispose,
  }
}

// @module scheduler
import { createScheduler } from '../modules/scheduler/index'
export function queueWork(work: () => void) {
  const jobs = createScheduler()
  jobs.schedule({ run: work })
  jobs.runFrame(2)
  return jobs.dispose
}

// @module share
import { share } from '../modules/share/index'
export function invite() {
  return share({ title: '一起玩', query: 'from=invite' })
}

// @module sidebar
import { hasSidebar, openSidebar } from '../modules/sidebar/index'
export async function revisit() {
  if (await hasSidebar()) await openSidebar()
}

// @module storage
import { createStorage } from '../modules/storage/index'
export function bestScore() {
  const slot = createStorage('demo').slot('best', {
    version: 1,
    valid: (v): v is number => Number.isSafeInteger(v),
  })
  const previous = slot.read()
  return previous.found ? previous.value : 0
}

// @module timing
import { createStartup } from '../modules/timing/index'
export function markReady() {
  const startup = createStartup()
  startup.mark('ready')
  return startup.read()
}

// @module ui
import { createUI, type Panel } from '../modules/ui/index'
export function setupPopup(load: () => Promise<Panel>) {
  const ui = createUI()
  return {
    open: () => ui.open({ key: 'settings', load }),
    close: () => ui.close('settings'),
    dispose: ui.dispose,
  }
}

// @module update
import { onUpdate } from '../modules/update/index'
export function watchUpdates(ready: () => void) {
  return onUpdate((state) => {
    if (state === 'ready') ready()
  })
}

// @module viewport
import { fitSurface } from '../modules/viewport/index'
export function layout(width: number, height: number) {
  return fitSurface({ width: 375, height: 812 }, width, height)
}

// @module virtual-list
import { createVirtualList } from '../modules/virtual-list/index'
export function rows() {
  const list = createVirtualList({
    rowHeight: 48,
    create: () => ({ index: 0 }),
    bind: ({ item, index }) => {
      item.index = index
    },
    recycle: () => {},
    destroy: () => {},
  })
  list.update(100, 0, 480)
  return list
}

// @module warmup
import { warmup } from '../modules/warmup/index'
export function preloadMenu(load: () => Promise<void>) {
  const batch = warmup([{ key: 'menu', run: load }], { perFrame: 1 })
  return batch.done
}
