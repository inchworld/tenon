import { manager } from './driver'
import { optional } from '../bridge/index'
export interface UpdateManager {
  onCheckForUpdate?(fn: (result: { hasUpdate: boolean }) => void): void
  onUpdateReady(fn: () => void): void
  onUpdateFailed(fn: () => void): void
  applyUpdate(): void
}
export type UpdateState = 'unsupported' | 'checking' | 'current' | 'downloading' | 'ready' | 'failed'
let host: UpdateManager | undefined,
  state: UpdateState = 'unsupported'
const clients = new Set<(s: UpdateState) => void>()
function publish(value: UpdateState) {
  state = value
  for (const fn of Array.from(clients)) fn(value)
}
/** Native update managers are singletons and may have no off methods. */
export function onUpdate(fn: (s: UpdateState) => void) {
  if (!host) {
    host = optional(manager)
    if (host) {
      state = 'checking'
      host.onCheckForUpdate?.((r) => {
        if (state !== 'ready') publish(r.hasUpdate ? 'downloading' : 'current')
      })
      host.onUpdateReady(() => publish('ready'))
      host.onUpdateFailed(() => publish('failed'))
    }
  }
  fn(state)
  clients.add(fn)
  return () => {
    clients.delete(fn)
  }
}
/** Only after user confirmation and saving progress. */
export function applyUpdate() {
  if (!host || state !== 'ready') return false
  host.applyUpdate()
  return true
}
