/** Callback API boundary. Never retry a write automatically after a timeout. */
export interface Callbacks<T> {
  success(data: T): void
  fail(error: unknown): void
}
export function invoke<T>(start?: (callbacks: Callbacks<T>) => void, timeoutMs = 15000): Promise<T> {
  if (!start) return Promise.reject(new Error('unsupported'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    function fail(error: unknown) {
      clearTimeout(timer)
      reject(error ?? new Error('host error'))
    }
    try {
      start({
        success(value) {
          clearTimeout(timer)
          resolve(value)
        },
        fail,
      })
    } catch (error) {
      fail(error)
    }
  })
}
export function optional<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}
