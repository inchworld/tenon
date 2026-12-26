import type { Sender } from './index'
declare const tt: {
  shareAppMessage(data: {
    templateId?: string
    channel?: string
    desc?: string
    title: string
    query?: string
    imageUrl?: string
    success(): void
    cancel(): void
    fail(e?: { errMsg?: string }): void
  }): void
}
export const send: Sender = ({ title, query, imageUrl, templateId, desc, invite }, done) => {
  if (typeof tt === 'undefined' || !tt.shareAppMessage) return done('unsupported')
  tt.shareAppMessage({
    title,
    templateId,
    desc,
    ...(invite ? { channel: 'invite' } : {}),
    query,
    imageUrl,
    success: () => done('confirmed'),
    cancel: () => done('cancelled'),
    fail: (e) => done(/cancel/i.test(e?.errMsg ?? '') ? 'cancelled' : 'error'),
  })
}

import type { ShareContent } from './index'
type Listener = () => object
interface MenuHost {
  onShareAppMessage?(fn: Listener): void
  offShareAppMessage?(fn: Listener): void
}
export function menu(card: () => ShareContent, timeline: boolean, fail: () => void) {
  if (typeof tt === 'undefined') return
  const host = tt as MenuHost
  if (!host.onShareAppMessage) return
  let active = true
  const get = () => {
    if (!active) return {}
    const { title, query, imageUrl, templateId, desc } = card()
    return { title, query, imageUrl, templateId, desc }
  }
  function off() {
    if (!active) return
    active = false
    host.offShareAppMessage?.(get)
  }
  try {
    host.onShareAppMessage(get)

    return off
  } catch {
    off()
    fail()
  }
}
