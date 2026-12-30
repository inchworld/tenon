/**
 * @summary 页面 Prefab 挂载与 LRU 缓存。
 * @keywords 页面 缓存 预制体
 * @limit capacity 包含当前缓存页；默认不限制；0 禁用缓存；挂载被新切换取代时抛 Page mount superseded。
 * @example examples/optimization.ts
 * @verify 缓存上限、复用、evict、切换重入。
 */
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
  type Page = { node: Node; prefab: Prefab; release?: () => void }
  let active: Page | undefined,
    revision = 0,
    disposed = false
  function evict(prefab: Prefab) {
    const node = cache.get(prefab)
    if (!node) return
    cache.delete(prefab)
    if (node !== active?.node && node.isValid) node.destroy()
  }
  function trim(keep = 0) {
    if (!Number.isSafeInteger(keep) || keep < 0) throw RangeError('Invalid page capacity')
    const errors = []
    for (const prefab of Array.from(cache.keys()).slice(0, Math.max(0, cache.size - keep))) {
      try {
        evict(prefab)
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw errors[0]
  }
  function clearCache() {
    trim()
  }
  function detach(node: Node, prefab: Prefab, cached: boolean) {
    try {
      node.removeFromParent()
    } catch (error) {
      // A half-detached page is unsafe to reuse. A nested mount may already own it.
      if (cached && active?.node !== node && cache.get(prefab) === node) evict(prefab)
      throw error
    } finally {
      if (!cached) node.destroy()
    }
  }
  function clear(retain?: Prefab) {
    const ticket = ++revision
    if (!active) return ticket
    // Cleanup may itself switch pages. Leave the node visible to a nested clear,
    // but hand off the cleanup exactly once.
    const { node, prefab, release } = active
    active.release = undefined
    let unbound = false
    try {
      release?.()
      unbound = true
    } finally {
      if (ticket === revision) {
        active = undefined
        if (!unbound) cache.delete(prefab)
        const cached = cache.get(prefab) === node
        if (node.isValid && (!cached || prefab !== retain)) detach(node, prefab, cached)
      }
    }
    return ticket
  }
  return {
    clear() {
      clear()
    },
    evict,
    clearCache,
    trim,
    get cached() {
      return cache.size
    },
    mount(prefab: Prefab, bind: (node: Node, reused: boolean) => void | (() => void), keep = false): Node {
      if (disposed) throw Error('Pages disposed')
      const ticket = clear(prefab)
      if (ticket !== revision) throw Error(disposed ? 'Pages disposed' : 'Page mount superseded')
      const old = cache.get(prefab)
      const reused = !!old?.isValid
      const node = reused ? old! : instantiate(prefab)
      if (ticket !== revision) {
        if (!reused && node.isValid) node.destroy()
        throw Error(disposed ? 'Pages disposed' : 'Page mount superseded')
      }
      const page: Page = { node, prefab }
      active = page
      cache.delete(prefab)
      if (keep && capacity) cache.set(prefab, node)
      try {
        if (cache.size > capacity) evict(cache.keys().next().value!)
        if (active === page && node.parent !== parent) parent.addChild(node)
        if (active === page) {
          const release = bind(node, reused)
          if (active === page) page.release = release || undefined
          else if (typeof release === 'function') release()
        }
        return node
      } catch (error) {
        if (active === page) {
          cache.delete(prefab)
          clear()
        }
        throw error
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      try {
        clear()
      } finally {
        clearCache()
      }
    },
  }
}
