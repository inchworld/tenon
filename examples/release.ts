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
import { previewBuild } from '../modules/environment/index'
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
// Single-player default. For multiple accounts or seasons, pass the current player's board to both helpers.
const defaultBoard = createFriendRank(previewBuild ? 'test' : 'best', '好友榜')
export async function onNewRecord(score: number, allowMetrics: boolean, board = defaultBoard) {
  if (allowMetrics) reportEvent('best_score', { score })
  void vibrate('light')
  if (platform.supports('rank')) await board.submitBest(Math.min(score, maxRankScore))
}
export function showFriends(board = defaultBoard) {
  return board.show('friend')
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
import { createAds, type AdsConfig } from '../modules/ads/index'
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

export function initServices(adConfig: AdsConfig | string, consent: boolean) {
  const track = createAnalytics({
    enabled: consent,
    events: { shown: 'video_shown' },
    common: { target: platform.target },
  })
  // Keep the old single-ID example's preview behavior for existing callers.
  const config: AdsConfig =
    typeof adConfig === 'string'
      ? { mode: previewBuild ? 'mock' : 'real', units: { hint: adConfig }, mockOutcome: 'cancelled' }
      : adConfig
  const ads = createAds(config, { showFirst: true })
  const board = createFriendRank(previewBuild ? 'test' : 'best', 'Best', { pageSize: 6, suffix: ' pts' })
  const off = shareMenu(() => ({ title: 'Play', query: 'source=menu' }), { timeline: true })
  return {
    board, // await board.show('friend'), board.page(1), or board.show('all') on Douyin
    submit: (best: number) => board.submitBest(Math.min(best, maxRankScore)),
    available: () => ads.isSupported('hint'),
    request: () => ads.showRewarded('hint', config.mode === 'real' ? () => track.track('shown') : undefined),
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
      applyFrameRate((target = rate.resume()), true)
    }
  })
  return {
    dispose,
    resume() {
      stats.reset()
      applyFrameRate((target = rate.resume()), true)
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
  const pages = createPages(parent, 3) // Evict the least recently used retained page above three.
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
// One writer per player. Coalesce frequent changes for up to one second.
export function bufferedProgress(gameId: string, onError: (error: unknown) => void) {
  const slot = createStorage(gameId).slot('progress', {
    version: 1,
    valid: (value): value is number => Number.isSafeInteger(value),
  })
  const scope = createScope()
  let cancel: (() => void) | undefined
  function flush() {
    cancel?.()
    cancel = undefined
    return slot.flush()
  }
  function autosave() {
    try {
      flush()
    } catch (error) {
      onError(error)
    }
  }
  scope.own(
    onGameVisibility((visible) => {
      if (!visible) autosave()
    }),
  )
  return {
    read: slot.read,
    change(value: number) {
      if (scope.disposed) throw Error('Progress disposed')
      slot.defer(() => value)
      cancel ??= scope.after(1000, autosave)
    },
    flush, // Call at a checkpoint. A failed save stays dirty for retry.
    dispose() {
      scope.dispose()
      flush()
    },
  }
}
// Keep one instance per player. Await save() before confirming a checkpoint.
export function inventorySaves(gameId: string) {
  type Inventory = { revision: number; items: { id: number; amount: number }[] }
  const slot = createStorage(gameId).slot('inventory', {
    version: 1,
    valid(value): value is Inventory {
      const data = value as Inventory
      return (
        Number.isSafeInteger(data?.revision) &&
        Array.isArray(data.items) &&
        data.items.every((item) => Number.isSafeInteger(item?.id) && Number.isSafeInteger(item.amount))
      )
    },
  })
  return {
    read: slot.read,
    save: slot.writeAsync,
    // For frequent changes, queue the latest state and call autosave once per save interval.
    changed: (latest: Inventory) => slot.defer(() => latest),
    autosave: slot.flushAsync,
    // On hide, synchronously commit pending changes if the next frame might never arrive.
    flushOnHide: slot.flush,
  }
}
// Use this instead of inventorySaves after upgrading. Leave the old slot untouched.
export async function openPagedInventory(gameId: string) {
  type Item = { id: number; amount: number }
  type Page = [number, number][]
  const pack = (items: readonly Item[]): Page => items.map(({ id, amount }) => [id, amount])
  const save = createStorage(gameId).partitioned('inventory', {
    version: 1,
    valid(data, name): data is number | Page {
      if (name === 'revision') return Number.isSafeInteger(data)
      return (
        /^bag\/[0-9]+$/.test(name) &&
        Array.isArray(data) &&
        data.length <= 512 &&
        data.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isSafeInteger))
      )
    },
  })
  if (!(await save.readAsync()).found) {
    const old = inventorySaves(gameId).read()
    if (old.found) {
      const { items, revision } = old.value
      if (
        Object.keys(old.value).some((k) => k !== 'items' && k !== 'revision') ||
        items.some((item) => Object.keys(item).some((k) => k !== 'id' && k !== 'amount'))
      )
        throw Error('Extend the import for additional inventory fields')
      save.set('revision', revision)
      for (let i = 0; i < items.length; i += 512)
        save.defer('bag/' + i / 512, () => pack(items.slice(i, i + 512)))
      await save.flushAsync()
    }
  }
  return {
    read: save.read,
    readAsync: save.readAsync,
    change(page: number, items: readonly Item[], revision: number) {
      if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(revision))
        throw Error('Invalid page or revision')
      save.set('bag/' + page, pack(items))
      save.set('revision', revision)
    },
    autosave: save.flushAsync,
    flushOnHide: save.flush,
  }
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
