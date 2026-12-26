import type { Sender } from './index'
declare const wx: { shareAppMessage(data: { title: string; query?: string; imageUrl?: string }): void }
export const send: Sender = ({ title, query, imageUrl, invite }, done) => {
  if (invite || typeof wx === 'undefined' || !wx.shareAppMessage) return done('unsupported')
  wx.shareAppMessage({ title, query, imageUrl })
  done('requested')
}

import type { ShareContent } from './index'
type Listener = () => object
interface MenuHost {
  onShareAppMessage?(fn: Listener): void
  offShareAppMessage?(fn: Listener): void
  onShareTimeline?(fn: Listener): void
  offShareTimeline?(fn: Listener): void
  showShareMenu?(options: { menus: string[]; fail: () => void }): void
}
export function menu(card: () => ShareContent, timeline: boolean, fail: () => void) {
  if (typeof wx === 'undefined') return
  const host = wx as MenuHost
  if (!host.onShareAppMessage) return
  let active = true
  const get = () => {
    if (!active) return {}
    const { title, query, imageUrl } = card()
    return { title, query, imageUrl }
  }
  function off() {
    if (!active) return
    active = false
    host.offShareAppMessage?.(get)
    if (timeline) host.offShareTimeline?.(get)
  }
  try {
    host.onShareAppMessage(get)
    const menus = ['shareAppMessage']
    if (timeline && host.onShareTimeline) {
      host.onShareTimeline(get)
      menus.push('shareTimeline')
    }
    host.showShareMenu?.({ menus, fail })
    return off
  } catch {
    off()
    fail()
  }
}
