export function subscribe(fn: (shown: boolean) => void, own: (off: () => void) => void) {
  if (typeof document === 'undefined') return
  const change = () => fn(!document.hidden)
  change()
  own(() => document.removeEventListener('visibilitychange', change))
  document.addEventListener('visibilitychange', change)
}
