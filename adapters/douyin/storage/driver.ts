export const frame =
  typeof requestAnimationFrame === 'function' ? (run: () => void) => requestAnimationFrame(run) : undefined

declare const tt: {
  getStorageSync(key: string): unknown
  setStorageSync(key: string, value: string): void
  removeStorageSync(key: string): void
}
export const driver = {
  get(key: string) {
    const value = tt.getStorageSync(key)
    return value === '' || value == null ? null : String(value)
  },
  set: (key: string, value: string) => tt.setStorageSync(key, value),
  remove: (key: string) => tt.removeStorageSync(key),
}
