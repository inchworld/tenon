/**
 * @summary 事件分发、作用域清理、计时与逆序释放。
 * @keywords 事件 清理 定时器 作用域
 * @limit createScope.dispose 逆序执行并聚合错误；on 返回的解绑幂等；嵌套 emit 只观察移除。
 * @example examples/start.ts
 * @verify 逆序清理、重复解绑不移除新订阅、定时取消。
 */
export type Release = () => void
export interface Clock {
  after(ms: number, run: () => void): Release
}
export const realClock: Clock = {
  after(ms, run) {
    const id = setTimeout(run, ms)
    return () => clearTimeout(id)
  },
}

// Creator 3.8.8 compiles iterable spread to Array.concat, which does not expand a Set.
export function createEvents<Events extends object>() {
  type Listener = { fn?: (payload: any) => void }
  type Channel = { live: Set<Listener>; snapshot?: Listener[] }
  const listeners = new Map<keyof Events, Channel>()
  return {
    on<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): Release {
      let channel = listeners.get(event)
      if (!channel) listeners.set(event, (channel = { live: new Set() }))
      const listener: Listener = { fn }
      channel.live.add(listener)
      channel.snapshot = undefined
      return () => {
        if (!channel.live.delete(listener)) return
        listener.fn = undefined
        channel.snapshot = undefined
        if (!channel.live.size) listeners.delete(event)
      }
    },
    emit<K extends keyof Events>(event: K, value: Events[K]) {
      const channel = listeners.get(event)
      if (!channel) return
      // Nested emits see new subscriptions. The current pass only observes removals.
      const list = (channel.snapshot ??= Array.from(channel.live))
      for (let i = 0; i < list.length; i++) {
        const fn = list[i].fn
        if (fn) fn(value)
      }
    },
  }
}

/** Own cleanups in registration order. Dispose returns any errors in reverse order. */
export function createScope(clock: Clock = realClock) {
  let disposed = false
  const tasks = new Set<Release>()
  function own(fn: Release): Release {
    if (disposed) {
      fn()
      return () => {}
    }
    const release = () => {
      if (tasks.delete(release)) fn()
    }
    tasks.add(release)
    return release
  }
  return {
    own,
    get disposed() {
      return disposed
    },
    after(ms: number, fn: Release) {
      if (disposed) throw Error('Scope disposed')
      let clear: Release | undefined
      const cancel = own(() => clear?.())
      try {
        clear = clock.after(ms, () => {
          if (!tasks.has(cancel)) return
          cancel()
          if (!disposed) fn()
        })
      } catch (e) {
        cancel()
        throw e
      }
      return cancel
    },
    dispose() {
      disposed = true
      const errors: unknown[] = []
      for (const task of Array.from(tasks).reverse()) {
        try {
          task()
        } catch (e) {
          errors.push(e)
        }
      }
      return errors
    },
  }
}
