/**
 * @summary Prefab 实例池，共享一个资源租用。
 * @keywords 预制体 对象池 复用 prefab
 * @limit 归还先移出父节点再 reset；先销毁池再释放资源所有者；Node 失效自动销毁。
 * @example examples/optimization.ts
 * @verify 复用、reset、dispose 顺序。
 */
import { instantiate, type Node, type Prefab } from 'cc'
import { createPool } from '../pool/index'
/** Acquire one owned prefab lease for all instances. Dispose the pool before the asset owner. */
export function createPrefabPool(options: {
  load(): Promise<{ value: Prefab; release(): void }>
  capacity: number
  reset(node: Node): void
}) {
  let disposed = false,
    lease: Awaited<ReturnType<typeof options.load>> | undefined,
    pending: Promise<void> | undefined
  const pool = createPool<Node>({
    capacity: options.capacity,
    create: () => instantiate(lease!.value),
    valid: (node) => node.isValid,
    reset(node) {
      node.removeFromParent()
      options.reset(node)
    },
    destroy(node) {
      if (node.isValid) node.destroy()
    },
  })
  function ready(): Promise<void> {
    if (disposed) return Promise.reject(Error('Pool disposed'))
    if (lease) return Promise.resolve()
    return (pending ??= Promise.resolve()
      .then(() => {
        if (disposed) throw Error('Pool disposed')
        return options.load()
      })
      .then((asset) => {
        if (disposed) {
          asset.release()
          throw Error('Pool disposed')
        }
        lease = asset
      })
      .finally(() => {
        pending = undefined
      }))
  }
  return {
    ready,
    async borrow() {
      await ready()
      return pool.borrow()
    },
    async prewarm(count?: number) {
      await ready()
      return pool.prewarm(count)
    },
    release: pool.release,
    trim: pool.trim,
    stats: pool.stats,
    dispose() {
      if (disposed) return
      disposed = true
      try {
        pool.dispose()
      } finally {
        lease?.release()
        lease = undefined
      }
    },
  }
}
