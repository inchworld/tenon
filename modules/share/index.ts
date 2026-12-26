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
