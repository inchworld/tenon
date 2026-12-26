export const frame =
  typeof requestAnimationFrame === 'function' ? (run: () => void) => requestAnimationFrame(run) : undefined

export const driver = {
  get: (key: string) => localStorage.getItem(key),
  set: (key: string, value: string) => localStorage.setItem(key, value),
  remove: (key: string) => localStorage.removeItem(key),
}
