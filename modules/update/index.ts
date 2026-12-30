/**
 * @summary 宿主更新管理器状态与重启确认。
 * @keywords 更新 重启
 * @support web unsupported 无宿主更新管理器
 * @limit 仅在 ready 状态允许 applyUpdate；宿主无 off 方法，管理器为单例。
 * @example examples/release.ts
 * @verify checking/current/downloading/ready/failed、重复订阅、apply 前置。
 */
import { manager } from './driver'
import { observers, optional } from '../bridge/index'
export interface UpdateManager {
  onCheckForUpdate?(fn: (result: { hasUpdate: boolean }) => void): void
  onUpdateReady(fn: () => void): void
  onUpdateFailed(fn: () => void): void
  applyUpdate(): void
}
export type UpdateState = 'unsupported' | 'checking' | 'current' | 'downloading' | 'ready' | 'failed'
let host: UpdateManager | undefined,
  state: UpdateState = 'unsupported'
const clients = observers<UpdateState>()
function watch(native: UpdateManager) {
  let active = true
  function publish(value: UpdateState) {
    if (!active) return
    state = value
    clients.publish(value)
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
  return clients.subscribe(fn, state)
}
/** Only after user confirmation and saving progress. */
export function applyUpdate() {
  if (!host || state !== 'ready') return false
  host.applyUpdate()
  return true
}
