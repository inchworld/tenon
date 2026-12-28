declare const tt: {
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
  if (typeof tt === 'undefined' || !tt.onMemoryWarning) return () => {}
  listeners.add(listener)
  if (!attached) {
    attached = true
    try {
      tt.onMemoryWarning(notify)
    } catch {
      attached = false
    }
  }
  return () => {
    if (!listeners.delete(listener) || listeners.size || !attached || !tt.offMemoryWarning) return
    try {
      tt.offMemoryWarning(notify)
      attached = false
    } catch {
      /* Reuse the installed hook. */
    }
  }
}
