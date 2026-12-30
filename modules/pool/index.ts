/**
 * @summary 对象复用、容量、预热、裁减与命中统计。
 * @keywords 池 复用 对象池
 * @limit capacity 只限制空闲对象；trim 不回收正在借出的对象。
 * @example examples/start.ts
 * @verify 复用/销毁计数、valid、dispose。
 */
/** Capacity limits idle storage only. The owner may trim idle objects under memory pressure. */
export function createPool<T extends object>(options: {
  create(): T
  reset(item: T): void
  destroy(item: T): void
  valid?(item: T): boolean
  capacity: number
}) {
  const { capacity } = options
  function count(n: number) {
    if (!Number.isSafeInteger(n) || n < 0) throw RangeError('Invalid capacity')
    return Math.min(capacity, n)
  }
  count(capacity)
  const idle: T[] = [],
    active = new Set<T>()
  let disposed = false,
    created = 0,
    hits = 0,
    borrowed = 0,
    peak = 0,
    destroyed = 0
  function destroy(item: T) {
    destroyed++
    options.destroy(item)
  }
  function make() {
    if (disposed) throw Error('Pool disposed')
    const item = options.create()
    if (active.has(item) || idle.includes(item)) throw Error('Factory returned owned item')
    created++
    if (disposed) {
      destroy(item)
      throw Error('Pool disposed')
    }
    return item
  }
  function retain(item: T) {
    try {
      options.reset(item)
    } catch (e) {
      destroy(item)
      throw e
    }
    const reusable = !disposed && idle.length < capacity && valid(item)
    if (!reusable || disposed || idle.length >= capacity) destroy(item)
    else idle.push(item)
  }
  function valid(item: T) {
    try {
      return options.valid?.(item) ?? true
    } catch (e) {
      destroy(item)
      throw e
    }
  }
  function clear(items: T[]) {
    const errors = []
    for (const item of items)
      try {
        destroy(item)
      } catch (e) {
        errors.push(e)
      }
    if (errors.length) throw errors[0]
  }
  return {
    borrow() {
      if (disposed) throw Error('Pool disposed')
      let item: T | undefined
      while (idle.length) {
        const candidate = idle.pop()!
        if (valid(candidate) && !disposed) {
          item = candidate
          hits++
          break
        }
        destroy(candidate)
      }
      item ??= make()
      active.add(item)
      borrowed++
      peak = Math.max(peak, active.size)
      return item
    },
    release(item: T) {
      if (!active.delete(item)) throw Error('Foreign or already released item')
      if (valid(item)) retain(item)
      else destroy(item)
    },
    prewarm(target = capacity) {
      const size = count(target)
      if (disposed) throw Error('Pool disposed')
      const missing = size - idle.length
      for (let i = 0; i < missing && idle.length < size && !disposed; i++) retain(make())
      return idle.length
    },
    trim(keep = 0) {
      clear(idle.splice(count(keep)))
    },
    stats() {
      return {
        created,
        borrowed,
        active: active.size,
        idle: idle.length,
        peak,
        hits,
        hitRate: borrowed ? hits / borrowed : 0,
        destroyed,
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      const all = Array.from(active).concat(idle)
      active.clear()
      idle.length = 0
      clear(all)
    },
  }
}
