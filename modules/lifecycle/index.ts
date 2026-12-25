import { subscribe } from './driver'
import type { Release } from '../core/index'
/** Delivers initial foreground state, then changes. */
export function onForeground(listener: (visible: boolean) => void): Release {
  let last: boolean | undefined
  const off = subscribe((value: boolean) => {
    if (last !== value) {
      last = value
      listener(value)
    }
  })
  return () => {
    if (last !== undefined) {
      last = undefined
      off()
    }
  }
}
