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
  type Entry = Pick<Popup, 'key' | 'load' | 'layer' | 'mask'> & {
    ready: Promise<boolean>
    resolve(open: boolean): void
    reject(e: unknown): void
    cleanup?: Release
  }
  const entries = new Map<string, Entry>()
  const queue: Entry[] = []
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
    const index = queue.indexOf(entry)
    if (index >= 0) queue.splice(index, 1)
    // Cleanup can open or close popups and start a different queue head.
    const next = index === 0 ? queue[0] : undefined
    try {
      entry.cleanup?.()
    } finally {
      if (!disposed && next && queue[0] === next) void start(next)
    }
  }
  return {
    open(options: Popup): Promise<boolean> {
      if (disposed) return Promise.resolve(false)
      const { key } = options
      const old = entries.get(key)
      if (old) return old.ready
      // A caller can reuse its options while this popup waits in the queue.
      const { load, layer, mask, queue: queued } = options
      let resolve!: Entry['resolve'], reject!: Entry['reject']
      const ready = new Promise<boolean>((yes, no) => {
        resolve = yes
        reject = no
      })
      const entry = { key, load, layer, mask, ready, resolve, reject }
      entries.set(key, entry)
      if (!queued || queue.push(entry) === 1) void start(entry)
      return ready
    },
    close,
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
