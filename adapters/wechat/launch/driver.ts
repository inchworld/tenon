import type { Entry } from './index'
import { optional } from '../bridge/index'
declare const wx: {
  getLaunchOptionsSync?(): Entry
  getEnterOptionsSync?(): Entry
  onShow(cb: (entry: Entry) => void): void
  offShow?(cb: (entry: Entry) => void): void
}

export function read(cold: boolean) {
  if (typeof wx === 'undefined') return
  return cold ? wx.getLaunchOptionsSync?.() : (wx.getEnterOptionsSync?.() ?? wx.getLaunchOptionsSync?.())
}
export function listen(cb: (entry: Entry) => void) {
  if (typeof wx === 'undefined' || !wx.onShow) return () => {}
  const off = () => wx.offShow?.(cb)
  try {
    wx.onShow(cb)
    return off
  } catch (error) {
    optional(off)
    throw error
  }
}
