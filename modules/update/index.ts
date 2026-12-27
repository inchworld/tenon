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
function watch(native: UpdateManager) {
  let active = true
  function publish(value: UpdateState) {
    if (!active) return
    state = value
    for (const fn of Array.from(clients)) if (clients.has(fn)) fn(value)
  }
  state = 'checking'
  try {
    native.onCheckForUpdate?.((r) => {
      if (state !== 'ready') publish(r.hasUpdate ? 'downloading' : 'current')
    })
    native.onUpdateReady(() => publish('ready'))
    native.onUpdateFailed(() => publish('failed'))
  } catch (error) {
    active = false
    host = undefined
    state = 'unsupported'
    throw error
  }
}
/** Native update managers are singletons and may have no off methods. */
export function onUpdate(fn: (s: UpdateState) => void) {
  if (!host) {
    host = optional(manager)
    if (host) watch(host)
  }
  fn(state)
  const client = (value: UpdateState) => fn(value)
  clients.add(client)
  return () => {
    clients.delete(client)
  }
}
/** Only after user confirmation and saving progress. */
export function applyUpdate() {
  if (!host || state !== 'ready') return false
  host.applyUpdate()
  return true
}
