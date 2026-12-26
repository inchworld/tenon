// Copy the functions you need. In a game, import them through assets/tenon-api.ts.
import type { Node } from 'cc'
import { createScope } from '../modules/core/index'
import { platform } from '../modules/platform/index'
import { bindViewport, edgeOffset } from '../modules/viewport/index'
import { deviceInfo, vibrate } from '../modules/device/index'
import { onUpdate, applyUpdate } from '../modules/update/index'
import { onEntry } from '../modules/launch/index'
import { hasSidebar, fromSidebar, openSidebar } from '../modules/sidebar/index'
import { reportEvent } from '../modules/analytics/index'
import { login } from '../modules/login/index'
import { onGameVisibility } from '../modules/lifecycle/index'
import { createFriendRank, maxRankScore } from '../modules/rank/index'
import { recordGame } from '../modules/recording/index'
import { createCloudSave, type CloudConfig } from '../modules/cloud/index'
import { createInterstitial } from '../modules/interstitial/index'
import { createBanner } from '../modules/banner/index'

export function mountPage(content: Node, backdrop: Node, header: Node) {
  const initialY = header.position.y
  return bindViewport(content, { width: 750, height: 1334 }, (v) => {
    // Backdrop is a centered sibling of content, both authored at the design size.
    backdrop.setScale(v.cover, v.cover, 1)
    header.setPosition(header.position.x, initialY + edgeOffset(v.extra, 36), header.position.z)
  })
}
export function entryPoint(
  showReturn: (returned: boolean) => void,
  showUpdate: (apply: () => boolean) => void,
) {
  const scope = createScope()
  scope.own(onEntry((entry) => showReturn(fromSidebar(entry))))
  scope.own(
    onUpdate((status) => {
      if (status === 'ready') showUpdate(applyUpdate)
    }),
  )
  return {
    canNavigate: () => hasSidebar(),
    // Call from a tap. Only onEntry tells the game whether the player returned.
    navigate: () => openSidebar(),
    dispose: scope.dispose,
  }
}

export async function account(exchange: (code: string) => Promise<void>) {
  const { code } = await login(true)
  if (!code) throw Error('Account login required')
  await exchange(code)
}
export async function saveBest(config: CloudConfig, best: number) {
  const save = createCloudSave(config, (n): n is number => Number.isSafeInteger(n))
  const old = await save.read('best')
  if (!old.found || best > old.value) return save.write('best', best, old.revision)
  return old
}
export async function onNewRecord(score: number, allowMetrics: boolean) {
  if (allowMetrics) reportEvent('best_score', { score })
  void vibrate('light')
  if (platform.supports('rank')) await createFriendRank('best', '好友榜').submit(score)
}
export function showFriends() {
  return createFriendRank('best', '好友榜').show()
}
export function betweenRounds(id: string) {
  const ad = createInterstitial(id)
  return { show: () => ad.show(), dispose: ad.dispose }
}
export function bannerAt(id: string, top: number) {
  const width = deviceInfo().windowWidth
  if (!width || !platform.supports('banner')) return
  return createBanner(id, { left: 0, top, width })
}
export function recordRound() {
  const recording = recordGame(30)
  return {
    finish: async () => {
      const { clip, error } = await recording.stop()
      if (!clip) throw error
      // Render the share control now. Invoke its callback synchronously from a later tap.
      return () => clip.share({ title: '本局回放', button: { left: 20, top: 100 } })
    },
    dispose: recording.dispose,
  }
}

// Each function is independent. Export only the imports your game uses.
import { createAds } from '../modules/ads/index'
import { previewBuild } from '../modules/environment/index'
import { previewAd } from '../modules/preview/index'
import { createAnalytics } from '../modules/analytics/index'
import { shareMenu } from '../modules/share/index'
import { FrameRate, applyFrameRate } from '../modules/performance/index'
import { frameStats } from '../modules/metrics/index'
import { createPages, requireNode } from '../modules/pages/index'
import { pageMargins, fitBackdrop } from '../modules/viewport/index'
import { createHaptics } from '../modules/device/index'
import { createStorage } from '../modules/storage/index'
import { preload } from '../modules/asset/index'
import type { createAudio } from '../modules/audio/index'
import type { Prefab, AudioClip } from 'cc'

export function initServices(unit: string, consent: boolean) {
  const track = createAnalytics({
    enabled: consent,
    events: { shown: 'video_shown' },
    common: { target: platform.target },
  })
  // Use previewAd('noFill') to keep the entry visible and exercise the fallback on click.
  const driver = previewAd('cancelled')
  const ads = createAds({ hint: driver ? 'test' : unit }, { driver, showFirst: true })
  const board = createFriendRank(previewBuild ? 'test' : 'best', 'Best', { pageSize: 6, suffix: ' pts' })
  const off = shareMenu(() => ({ title: 'Play', query: 'source=menu' }), { timeline: true })
  return {
    board, // await board.show('friend'), board.page(1), or board.show('all') on Douyin
    submit: (best: number) => board.submitBest(Math.min(best, maxRankScore)),
    available: () => ads.isSupported('hint'),
    request: () => ads.showRewarded('hint', () => track.track('shown')),
    dispose() {
      ads.dispose()
      off?.()
      board.hide()
    },
  }
}
export function pacing() {
  const rate = new FrameRate(),
    stats = frameStats()
  let target = rate.resume()
  applyFrameRate(target)
  const dispose = onGameVisibility((visible) => {
    if (visible) {
      stats.reset()
      applyFrameRate((target = rate.resume()))
    }
  })
  return {
    dispose,
    resume() {
      stats.reset()
      applyFrameRate((target = rate.resume()))
    },
    interact() {
      applyFrameRate((target = rate.interact()))
    },
    tick(dt: number, held: boolean) {
      stats.sample(dt * 1000)
      const next = rate.step(dt, held)
      if (next !== target) applyFrameRate((target = next))
    },
    stats,
  }
}
export function screen(parent: Node, content: Node, prefab: Prefab, cancel: () => void) {
  const pages = createPages(parent)
  const design = { width: 750, height: 1334 }
  pages.mount(
    prefab,
    (node) => {
      const move = pageMargins([requireNode(node, 'Heading')], [])
      const background = requireNode(node, 'Backdrop')
      return bindViewport(
        content,
        design,
        (v) => {
          move(v.extra)
          fitBackdrop(background, content, design)
        },
        cancel,
      )
    },
    true,
  )
  return pages
}
export function savedScore() {
  return createStorage('demo')
    .slot('score', {
      version: 1,
      valid: (n): n is number => Number.isSafeInteger(n),
      legacy: { key: 'old-score', decode: JSON.parse },
    })
    .read()
}
export function sounds(audio: ReturnType<typeof createAudio>, load: (name: string) => Promise<void>) {
  const pulse = createHaptics()
  return {
    warm: () => preload(['click', 'pop'], load, 2),
    play(clip: AudioClip) {
      void pulse()
      audio.oneShot(clip, 0.7)
    },
    update(dt: number, busy: boolean) {
      audio.duck(busy ? 0.4 : 1, Math.min(1, dt * 10))
    },
  }
}
