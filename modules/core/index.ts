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
  const listeners = new Map<keyof Events, Set<(payload: any) => void>>()
  return {
    on<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): Release {
      let set = listeners.get(event)
      if (!set) listeners.set(event, (set = new Set()))
      const listener = (value: Events[K]) => fn(value)
      set.add(listener)
      return () => {
        set.delete(listener)
        if (!set.size) listeners.delete(event)
      }
    },
    emit<K extends keyof Events>(event: K, value: Events[K]) {
      const set = listeners.get(event)
      if (set) for (const fn of Array.from(set)) if (set.has(fn)) fn(value)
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
