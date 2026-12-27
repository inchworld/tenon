/** Capacity limits retained idle objects. Active objects are destroyed on disposal. */
export function createPool<T extends object>(options: {
  create(): T
  reset(item: T): void
  destroy(item: T): void
  capacity: number
}) {
  if (!Number.isSafeInteger(options.capacity) || options.capacity < 0) throw Error('Invalid capacity')
  const idle: T[] = []
  const active = new Set<T>()
  let disposed = false
  return {
    borrow() {
      if (disposed) throw Error('Pool disposed')
      const item = idle.pop() ?? options.create()
      if (disposed) {
        options.destroy(item)
        throw Error('Pool disposed')
      }
      if (active.has(item)) throw Error('Factory returned active item')
      active.add(item)
      return item
    },
    release(item: T) {
      if (!active.delete(item)) throw Error('Foreign or already released item')
      try {
        options.reset(item)
      } catch (e) {
        options.destroy(item)
        throw e
      }
      if (disposed || idle.length >= options.capacity) options.destroy(item)
      else idle.push(item)
    },
    dispose() {
      if (disposed) return
      disposed = true
      const all = Array.from(active).concat(idle)
      active.clear()
      idle.length = 0
      const errors = []
      for (const item of all)
        try {
          options.destroy(item)
        } catch (e) {
          errors.push(e)
        }
      if (errors.length) throw errors[0]
    },
  }
}
