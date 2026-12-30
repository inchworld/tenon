/**
 * @summary 分享请求结果与菜单注册。
 * @keywords 分享 邀请
 * @support web conditional 依赖 navigator.share，不支持邀请
 * @support wechat native 只确认请求已派发
 * @limit requested 只表示已派发，confirmed 不保证送达；菜单返回注销函数；无需结果 API 的宿主返回 requested。
 * @example examples/start.ts
 * @verify 三端回调、取消/失败、解绑、菜单回调。
 */
import { send, menu } from './driver'
export interface ShareContent {
  title: string
  imageUrl?: string
  query?: string
  url?: string
  templateId?: string
  desc?: string
  invite?: boolean
}
/** requested = dispatched without a result API. confirmed = host confirmed, not recipient delivery. */
export type ShareStatus = 'requested' | 'confirmed' | 'unknown' | 'cancelled' | 'unsupported' | 'error'
export type Sender = (content: ShareContent, done: (status: ShareStatus) => void) => void
export function share(content: ShareContent, timeoutMs = 30000, sender: Sender = send): Promise<ShareStatus> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('unknown'), timeoutMs)
    const done = (status: ShareStatus) => {
      clearTimeout(timer)
      resolve(status)
    }
    try {
      sender(content, done)
    } catch {
      done('error')
    }
  })
}

/** Register from application startup. Release on shutdown. */
export function shareMenu(
  card: () => ShareContent,
  options: { timeline?: boolean; onError?: () => void } = {},
): (() => void) | undefined {
  return menu(card, !!options.timeline, () => options.onError?.()) || undefined
}
