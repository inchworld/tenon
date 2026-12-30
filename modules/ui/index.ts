/**
 * @summary 弹窗队列、分组、互斥标签、超时与异步退出。
 * @keywords 弹窗 遮罩 对话框
 * @limit 默认加载超时 15 秒，0 关闭；同 key 共用请求；exclusive 冲突立即返回 false；closeAsync 保留互斥至退出结束。
 * @example examples/start.ts
 * @verify 100 次弹窗、排队、超时、迟到回调、退出清理。
 */
import { realClock, type Clock, type Release } from '../core/index'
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
  /** Cross-group exclusions held through closeAsync. */
  tags?: readonly string[]
  timeoutMs?: number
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
export type PopupState = 'queued' | 'loading' | 'visible' | 'closing'
export function createUI(
  options: {
    clock?: Clock
    timeoutMs?: number
    onFailure?: (key: string, reason: 'timeout' | 'load' | 'show' | 'leave') => void
  } = {},
) {
  function fail(key: string, reason: 'timeout' | 'load' | 'show' | 'leave') {
    try {
      void Promise.resolve(options.onFailure?.(key, reason)).catch(() => {})
    } catch {}
  }
  const clock = options.clock ?? realClock
  type Entry = Pick<Popup, 'key' | 'load' | 'layer' | 'mask' | 'group'> & {
    tags: string[]
    state: PopupState
    timeoutMs: number
    timer?: Release
    leaving?: Promise<void>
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
  const held = new Set<string>(),
    waiting = new Set<Entry>()
  const blocked = (tags: string[]) => tags.some((t) => held.has(t))
  let disposed = false
  async function start(entry: Entry) {
    const { load, key, layer = 'popup', mask = true } = entry
    if (
      disposed ||
      entries.get(key) !== entry ||
      entry.state !== 'queued' ||
      (entry.group !== undefined && closing.has(entry.group))
    )
      return
    if (blocked(entry.tags)) {
      waiting.add(entry)
      return
    }
    waiting.delete(entry)
    for (const tag of entry.tags) held.add(tag)
    entry.state = 'loading'
    let stage: 'load' | 'show' = 'load'
    try {
      if (entry.timeoutMs)
        entry.timer = clock.after(entry.timeoutMs, () => {
          if (entries.get(key) !== entry || entry.state !== 'loading') return
          entry.reject(Error('Popup timeout: ' + key))
          close(key)
          fail(key, 'timeout')
        })
      if (entries.get(key) !== entry) return
      const panel = await loadPanel(load)
      entry.timer?.()
      entry.timer = undefined
      stage = 'show'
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
      entry.state = 'visible'
      entry.resolve(true)
    } catch (error) {
      entry.reject(error)
      if (entries.get(key) === entry) {
        close(key)
        fail(key, stage)
      }
    }
  }
  function close(key: string) {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    waiting.delete(entry)
    entry.timer?.()
    entry.timer = undefined
    if (entry.state !== 'queued') for (const tag of entry.tags) held.delete(tag)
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
      if (!disposed && entry.tags.length) for (const queued of Array.from(waiting)) void start(queued)
    }
  }
  return {
    open(popup: Popup): Promise<boolean> {
      if (disposed) return Promise.resolve(false)
      const { key } = popup
      const old = entries.get(key)
      if (old) return old.state === 'closing' ? Promise.resolve(false) : old.ready
      // A caller can reuse its options while this popup waits in the queue.
      const { load, layer, mask, group, priority = 0, policy, timeoutMs = options.timeoutMs ?? 15000 } = popup
      const tags = Array.from(new Set(popup.tags))
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || tags.some((t) => !t.trim()))
        throw Error('Invalid popup limits')
      if (!Number.isFinite(priority) || (group !== undefined && !group.trim()))
        throw Error('Invalid popup options')
      if (group !== undefined && closing.has(group)) return Promise.resolve(false)
      const id = group ?? defaultGroup
      const line = popup.queue || group !== undefined || policy ? (groups.get(id) ?? []) : undefined
      if (policy === 'exclusive' && (line?.length || blocked(tags))) return Promise.resolve(false)
      let resolve!: Entry['resolve'], reject!: Entry['reject']
      const ready = new Promise<boolean>((yes, no) => {
        resolve = yes
        reject = no
      })
      const entry: Entry = {
        key,
        load,
        layer,
        mask,
        group,
        priority,
        line,
        ready,
        resolve,
        reject,
        tags,
        state: 'queued',
        timeoutMs,
      }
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
    state(key: string) {
      return entries.get(key)?.state
    },
    /** Keep input and tags locked until the exit animation settles. close/closeGroup force teardown. */
    closeAsync(key: string, leave: () => Promise<void>): Promise<void> {
      const entry = entries.get(key)
      if (!entry) return Promise.resolve()
      if (entry.leaving) return entry.leaving
      if (entry.state !== 'visible') {
        close(key)
        return Promise.resolve()
      }
      entry.state = 'closing'
      return (entry.leaving = Promise.resolve()
        .then(() => (entries.get(key) === entry ? leave() : undefined))
        .catch((e) => {
          fail(key, 'leave')
          throw e
        })
        .finally(() => {
          if (entries.get(key) === entry) close(key)
        }))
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
