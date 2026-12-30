/**
 * @summary 回调 API 转 Promise 与状态观察者。
 * @keywords 回调 超时 promise
 * @limit invoke 超时不自动重试写操作；observers 嵌套发布只交付最新状态。
 * @example examples/release.ts
 * @verify 超时清理、失败隔离、嵌套发布。
 */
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

/** Replay the latest host state on subscription. Nested changes supersede the current delivery. */
export function observers<T>() {
  const listeners = new Set<(value: T) => void>()
  let revision = 0
  return {
    subscribe(fn: (value: T) => void, initial: T) {
      const listener = (value: T) => fn(value)
      listeners.add(listener)
      function off() {
        listeners.delete(listener)
      }
      try {
        listener(initial)
      } catch (error) {
        off()
        throw error
      }
      return off
    },
    publish(value: T) {
      const current = ++revision
      const errors: unknown[] = []
      for (const listener of Array.from(listeners)) {
        if (current !== revision) break
        if (!listeners.has(listener)) continue
        try {
          listener(value)
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length) throw errors[0]
    },
  }
}
