import { instantiate, type Node, type Prefab, type Component } from 'cc'
export function requireNode(root: Node, path: string): Node
export function requireNode<T extends Component>(root: Node, path: string, type: new () => T): T
export function requireNode<T extends Component>(root: Node, path: string, type?: new () => T) {
  const node = path ? root.getChildByPath(path) : root
  const result = type ? node?.getComponent(type) : node
  if (!result) throw Error(root.name + '/' + path + ': missing ' + (type?.name ?? 'node'))
  return result
}
/** Own only the active prefab and explicitly cached pages. */
export function createPages(parent: Node) {
  const cache = new Map<Prefab, Node>()
  let active: Node | undefined,
    cleanup: (() => void) | undefined,
    disposed = false
  function clear(retain?: Node) {
    const node = active,
      release = cleanup
    active = cleanup = undefined
    try {
      release?.()
    } finally {
      if (node?.isValid && node !== retain) {
        node.removeFromParent()
        if (!Array.from(cache.values()).includes(node)) node.destroy()
      }
    }
  }
  return {
    clear: () => clear(),
    mount(prefab: Prefab, bind: (node: Node, reused: boolean) => void | (() => void), keep = false) {
      if (disposed) throw Error('Pages disposed')
      const old = cache.get(prefab)
      const reused = !!old?.isValid
      clear(reused ? old : undefined)
      const node = (active = reused ? old! : instantiate(prefab))
      if (keep) cache.set(prefab, node)
      else cache.delete(prefab)
      try {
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
        for (const node of cache.values()) if (node.isValid) node.destroy()
        cache.clear()
      }
    },
  }
}
