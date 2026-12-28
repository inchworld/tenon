import type { Release } from '../core/index'
export interface Panel {
  /** Attach to the game's layer. Return cleanup for its mask and listeners. */
  show(layer: string, masked: boolean): Release
  dispose(): void
}
export interface Popup {
  key: string
  load(): Promise<Panel>
  layer?: string
  mask?: boolean
  queue?: boolean
  /** Named groups serialize independently. Higher priorities run first after the active panel. */
  group?: string
  priority?: number
  policy?: 'queue' | 'exclusive'
}
// Even a synchronous loader failure must advance the queue on a fresh stack.
function loadPanel(load: Popup['load']) {
  try {
    return load()
  } catch (error) {
    return Promise.reject(error)
  }
}
/** One controller per scene. A key identifies one queued, loading or visible popup. */
export function createUI() {
  type Entry = Pick<Popup, 'key' | 'load' | 'layer' | 'mask' | 'group'> & {
    line?: Entry[]
    priority: number
    ready: Promise<boolean>
    resolve(open: boolean): void
    reject(e: unknown): void
    cleanup?: Release
  }
  const entries = new Map<string, Entry>()
  const defaultGroup = Symbol()
  const groups = new Map<string | symbol, Entry[]>()
  const closing = new Set<string>()
  let disposed = false
  async function start(entry: Entry) {
    const { load, key, layer = 'popup', mask = true } = entry
    try {
      const panel = await loadPanel(load)
      if (entries.get(key) !== entry) return panel.dispose()
      let hide: Release
      try {
        hide = panel.show(layer, mask)
      } catch (e) {
        panel.dispose()
        throw e
      }
      entry.cleanup = () => {
        try {
          hide()
        } finally {
          panel.dispose()
        }
      }
      if (entries.get(key) !== entry) return entry.cleanup()
      entry.resolve(true)
    } catch (error) {
      entry.reject(error)
      if (entries.get(key) === entry) close(key)
    }
  }
  function close(key: string) {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    entry.resolve(false)
    const queue = entry.line ?? []
    const index = queue.indexOf(entry)
    if (index >= 0) queue.splice(index, 1)
    if (entry.line && !queue.length) groups.delete(entry.group ?? defaultGroup)
    // Cleanup can open or close popups and start a different queue head.
    const next = index === 0 ? queue[0] : undefined
    try {
      entry.cleanup?.()
    } finally {
      if (!disposed && next && queue[0] === next && (entry.group === undefined || !closing.has(entry.group)))
        void start(next)
    }
  }
  return {
    open(options: Popup): Promise<boolean> {
      if (disposed) return Promise.resolve(false)
      const { key } = options
      const old = entries.get(key)
      if (old) return old.ready
      // A caller can reuse its options while this popup waits in the queue.
      const { load, layer, mask, group, priority = 0, policy } = options
      if (!Number.isFinite(priority) || (group !== undefined && !group.trim()))
        throw Error('Invalid popup options')
      if (group !== undefined && closing.has(group)) return Promise.resolve(false)
      const id = group ?? defaultGroup
      const line = options.queue || group !== undefined || policy ? (groups.get(id) ?? []) : undefined
      if (policy === 'exclusive' && line?.length) return Promise.resolve(false)
      let resolve!: Entry['resolve'], reject!: Entry['reject']
      const ready = new Promise<boolean>((yes, no) => {
        resolve = yes
        reject = no
      })
      const entry = { key, load, layer, mask, group, priority, line, ready, resolve, reject }
      entries.set(key, entry)
      if (line) {
        groups.set(id, line)
        let index = line.length
        while (index > 1 && line[index - 1].priority < priority) index--
        line.splice(index, 0, entry)
      }
      if (!line || line.length === 1) void start(entry)
      return ready
    },
    close,
    closeGroup(group: string) {
      const line = groups.get(group)
      if (!line || closing.has(group)) return
      closing.add(group)
      try {
        for (const item of line.slice().reverse()) close(item.key)
      } finally {
        closing.delete(group)
      }
    },
    get count() {
      return entries.size
    },
    dispose() {
      disposed = true
      const errors = []
      for (const key of entries.keys())
        try {
          close(key)
        } catch (e) {
          errors.push(e)
        }
      if (errors.length) throw errors[0]
    },
  }
}
export { TenonView } from './view'
