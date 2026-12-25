import type { DeviceInfo, Pulse } from './index'
import { optional, invoke, type Callbacks } from '../bridge/index'
declare const tt: {
  getSystemInfoSync?(): DeviceInfo
  getMenuButtonLayout?(): { bottom: number }
  onWindowResize?(fn: () => void): void
  offWindowResize?(fn: () => void): void
  vibrateShort?(opts: Callbacks<void> & { type: Pulse }): void
  vibrateLong?(opts: Callbacks<void>): void
}
export function info(): DeviceInfo {
  return {
    ...optional(() => tt.getSystemInfoSync?.()),
    capsuleBottom: optional(() => tt.getMenuButtonLayout?.()?.bottom) ?? 0,
  }
}
export function resize(fn: () => void) {
  if (typeof tt !== 'undefined' && tt.onWindowResize && tt.offWindowResize) {
    tt.onWindowResize(fn)
    return () => tt.offWindowResize?.(fn)
  }
  return () => {}
}
export async function pulse(type: Pulse | 'long') {
  if (typeof tt === 'undefined') return false
  const method = type === 'long' ? tt.vibrateLong : tt.vibrateShort
  if (!method) return false
  await invoke<void>(
    (cb) => (type === 'long' ? tt.vibrateLong!(cb) : tt.vibrateShort!({ ...cb, type })),
    2000,
  )
  return true
}
