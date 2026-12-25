export function subscribe(fn: (shown: boolean) => void) {
  if (typeof document === 'undefined') {
    fn(true)
    return () => {}
  }
  const change = () => fn(!document.hidden)
  change()
  document.addEventListener('visibilitychange', change)
  return () => document.removeEventListener('visibilitychange', change)
}
