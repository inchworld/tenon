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
import { createFriendRank } from '../modules/rank/index'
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
