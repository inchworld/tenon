export const frame =
  typeof requestAnimationFrame === 'function' ? (run: () => void) => requestAnimationFrame(run) : undefined

declare const wx: {
  getStorageSync(key: string): unknown
  setStorageSync(key: string, value: string): void
  removeStorageSync(key: string): void
}
export const driver = {
  get(key: string) {
    const value = wx.getStorageSync(key)
    return value === '' || value == null ? null : String(value)
  },
  set: (key: string, value: string) => wx.setStorageSync(key, value),
  remove: (key: string) => wx.removeStorageSync(key),
}
