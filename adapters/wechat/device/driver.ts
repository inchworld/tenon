import type { DeviceInfo, Pulse } from './index'
import { optional, invoke, type Callbacks } from '../bridge/index'
declare const wx: {
  getWindowInfo?(): DeviceInfo
  getDeviceInfo?(): DeviceInfo
  getSystemInfoSync?(): DeviceInfo
  getMenuButtonBoundingClientRect?(): { bottom: number }
  onWindowResize?(fn: () => void): void
  offWindowResize?(fn: () => void): void
  vibrateShort?(opts: Callbacks<void> & { type: Pulse }): void
  vibrateLong?(opts: Callbacks<void>): void
}
export function info(): DeviceInfo {
  const a = optional(() => wx.getWindowInfo?.())
  const b = optional(() => wx.getDeviceInfo?.())
  const fallback = !a || !b ? optional(() => wx.getSystemInfoSync?.()) : undefined
  return {
    ...fallback,
    ...b,
    ...a,
    capsuleBottom: optional(() => wx.getMenuButtonBoundingClientRect?.()?.bottom) ?? 0,
  }
}
export function resize(fn: () => void) {
  if (typeof wx !== 'undefined' && wx.onWindowResize && wx.offWindowResize) {
    wx.onWindowResize(fn)
    return () => wx.offWindowResize?.(fn)
  }
  return () => {}
}
export async function pulse(type: Pulse | 'long') {
  if (typeof wx === 'undefined') return false
  const method = type === 'long' ? wx.vibrateLong : wx.vibrateShort
  if (!method) return false
  await invoke<void>(
    (cb) => (type === 'long' ? wx.vibrateLong!(cb) : wx.vibrateShort!({ ...cb, type })),
    2000,
  )
  return true
}
