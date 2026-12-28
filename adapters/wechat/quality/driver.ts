declare const wx: {
  onMemoryWarning?(fn: () => void): void
  offMemoryWarning?(fn: () => void): void
}
const listeners = new Set<() => void>()
let attached = false
function notify() {
  for (const fn of Array.from(listeners)) {
    if (listeners.has(fn))
      try {
        fn()
      } catch {
        /* Other scenes still need to release their caches. */
      }
  }
}
export function watch(listener: () => void) {
  if (typeof wx === 'undefined' || !wx.onMemoryWarning) return () => {}
  listeners.add(listener)
  if (!attached) {
    attached = true
    try {
      wx.onMemoryWarning(notify)
    } catch {
      attached = false
    }
  }
  return () => {
    if (!listeners.delete(listener) || listeners.size || !attached || !wx.offMemoryWarning) return
    try {
      wx.offMemoryWarning(notify)
      attached = false
    } catch {
      /* Reuse the installed hook. */
    }
  }
}
