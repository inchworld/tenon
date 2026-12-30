/**
 * @summary 固定行高虚拟列表的可视区绑定与复用。
 * @keywords 列表 滚动列表 虚拟列表 长列表
 * @limit 需要游戏自己创建/销毁节点；数据换序必须 refresh；异步写回前调用 binding.valid()。
 * @example examples/runtime.ts
 * @verify 视口滚动、缓冲行、强制刷新、复用与失效。
 */
export interface ListBinding<T> {
  readonly item: T
  readonly index: number
  /** Capture before asynchronous work. False after recycling, refresh or disposal. */
  valid(): boolean
}
/** Fixed-height rows. The owner supplies Prefab instances, positioning and input. */
export function createVirtualList<T extends object>(options: {
  rowHeight: number
  columns?: number
  bufferRows?: number
  create: () => T
  bind: (binding: ListBinding<T>) => void
  recycle: (item: T) => void
  destroy: (item: T) => void
}) {
  const { rowHeight, columns = 1, bufferRows = 0 } = options
  if (
    !(rowHeight > 0 && Number.isFinite(rowHeight)) ||
    !Number.isSafeInteger(columns) ||
    columns < 1 ||
    !Number.isSafeInteger(bufferRows) ||
    bufferRows < 0
  )
    throw Error('Invalid list layout')
  const active = new Map<number, ListBinding<T>>(),
    spare: T[] = []
  let top = 0,
    height = 0,
    total = 0,
    disposed = false,
    updating = false
  const pos = (i: number) => Math.floor(i / columns) * rowHeight
  const range = () => Math.max(0, Math.ceil(total / columns) * rowHeight - height)
  function visibleRatio(i: number) {
    if (i < 0 || i >= total || !Number.isInteger(i)) return 0
    const y = pos(i)
    return Math.max(0, Math.min(top + height, y + rowHeight) - Math.max(top, y)) / rowHeight
  }
  function update(count: number, offset: number, viewport: number, refresh = false) {
    if (disposed || updating) throw Error('List unavailable')
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !Number.isFinite(offset) ||
      !Number.isFinite(viewport) ||
      viewport < 0
    )
      throw Error('Invalid viewport')
    total = count
    height = viewport
    top = Math.max(0, Math.min(range(), offset))
    const first = Math.max(0, Math.floor(top / rowHeight) - bufferRows) * columns
    const end = height ? Math.min(total, (Math.ceil((top + height) / rowHeight) + bufferRows) * columns) : 0
    updating = true
    try {
      for (const [i, b] of active) {
        if (!refresh && i >= first && i < end) continue
        active.delete(i)
        try {
          options.recycle(b.item)
          spare.push(b.item)
        } catch (error) {
          options.destroy(b.item)
          throw error
        }
      }
      for (let i = first; i < end; i++) {
        if (active.has(i)) continue
        const item = spare.pop() ?? options.create()
        const binding: ListBinding<T> = { item, index: i, valid: () => active.get(i) === binding }
        active.set(i, binding)
        try {
          options.bind(binding)
        } catch (error) {
          active.delete(i)
          options.destroy(item)
          throw error
        }
      }
    } finally {
      updating = false
    }
  }
  return {
    update,
    visibleRatio,
    offsetFor(index: number) {
      if (!Number.isInteger(index) || index < 0 || index >= total) throw Error('Invalid list index')
      return Math.min(range(), pos(index))
    },
    at(index: number) {
      return active.get(index)
    },
    get count() {
      return active.size
    },
    trim() {
      for (const item of spare.splice(0)) options.destroy(item)
    },
    dispose() {
      if (updating) throw Error('List updating')
      if (disposed) return
      disposed = true
      const all = spare.splice(0)
      for (const b of active.values()) all.push(b.item)
      active.clear()
      let failure: unknown
      for (const item of all)
        try {
          options.destroy(item)
        } catch (e) {
          failure ??= e
        }
      if (failure) throw failure
    },
  }
}
