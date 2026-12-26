import { instantiate, type Node, type Prefab, type Component } from 'cc'
export function requireNode(root: Node, path: string): Node
export function requireNode<T extends Component>(root: Node, path: string, type: new () => T): T
export function requireNode<T extends Component>(root: Node, path: string, type?: new () => T) {
  const node = path ? root.getChildByPath(path) : root
  const result = type ? node?.getComponent(type) : node
  if (!result) throw Error(root.name + '/' + path + ': missing ' + (type?.name ?? 'node'))
  return result
}
/** Limit retained prefabs (including the current one) in least-recently-used order. */
export function createPages(parent: Node, capacity = Infinity) {
  if (capacity !== Infinity && (!Number.isSafeInteger(capacity) || capacity < 0))
    throw RangeError('Invalid page capacity')
  const cache = new Map<Prefab, Node>()
  let active: Node | undefined,
    activePrefab: Prefab | undefined,
    cleanup: (() => void) | undefined,
    disposed = false
  function evict(prefab: Prefab) {
    const node = cache.get(prefab)
    if (!node) return
    cache.delete(prefab)
    if (node !== active && node.isValid) node.destroy()
  }
  function clearCache() {
    for (const prefab of cache.keys()) evict(prefab)
  }
  function clear(retain?: Node) {
    const node = active,
      prefab = activePrefab,
      release = cleanup
    active = cleanup = undefined
    activePrefab = undefined
    try {
      release?.()
    } finally {
      if (node?.isValid && node !== retain) {
        node.removeFromParent()
        if (!prefab || cache.get(prefab) !== node) node.destroy()
      }
    }
  }
  return {
    clear: () => clear(),
    evict,
    clearCache,
    mount(prefab: Prefab, bind: (node: Node, reused: boolean) => void | (() => void), keep = false) {
      if (disposed) throw Error('Pages disposed')
      const old = cache.get(prefab)
      const reused = !!old?.isValid
      clear(reused ? old : undefined)
      const node = (active = reused ? old! : instantiate(prefab))
      activePrefab = prefab
      cache.delete(prefab)
      if (keep && capacity) cache.set(prefab, node)
      try {
        if (cache.size > capacity) evict(cache.keys().next().value!)
        if (node.parent !== parent) parent.addChild(node)
        cleanup = bind(node, reused) || undefined
        return node
      } catch (error) {
        cache.delete(prefab)
        clear()
        throw error
      }
    },
    dispose() {
      disposed = true
      try {
        clear()
      } finally {
        clearCache()
      }
    },
  }
}
