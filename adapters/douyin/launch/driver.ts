import type { Entry } from './index'
import { optional } from '../bridge/index'
declare const tt: {
  getLaunchOptionsSync?(): Entry
  getEnterOptionsSync?(): Entry
  onShow(cb: (entry: Entry) => void): void
  offShow?(cb: (entry: Entry) => void): void
}
type Early = { latest?: Entry; listener?: (entry: Entry) => void }
const early =
  typeof globalThis === 'undefined' ? undefined : (globalThis as { __tenonEntry?: Early }).__tenonEntry
export function read(cold: boolean) {
  if (typeof tt === 'undefined') return
  return cold
    ? tt.getLaunchOptionsSync?.()
    : (early?.latest ?? tt.getEnterOptionsSync?.() ?? tt.getLaunchOptionsSync?.())
}
export function listen(cb: (entry: Entry) => void) {
  if (early) {
    early.listener = cb
    return () => {
      if (early.listener === cb) delete early.listener
    }
  }
  if (typeof tt === 'undefined' || !tt.onShow) return () => {}
  const off = () => tt.offShow?.(cb)
  try {
    tt.onShow(cb)
    return off
  } catch (error) {
    optional(off)
    throw error
  }
}
