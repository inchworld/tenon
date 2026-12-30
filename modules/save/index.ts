/**
 * @summary 自动存档、防抖写本地、后台同步、冲突与恢复。
 * @keywords 存档 保存 后台保存 自动存档 自动保存 进度 持久化 断点续玩 金币 autosave progress
 * @support web conditional 仅本地存档，不启用云同步
 * @limit 每个玩家和槽一个实例；默认合并 250ms；切后台先写本地；首次已读云档本地失败时 load 拒绝并保留实例；重要结算调用 flush。
 * @example examples/autosave.ts
 * @verify 合并写入、后台刷新、坏档、迁移、冲突、离线重启、迟到回执。
 */
import { createStorage, type Store } from '../storage/index'
import { createCloudSave, SaveConflict, type DatabaseConfig, type CloudConfig } from '../cloud/index'
import { createScope, type Clock, type Release } from '../core/index'
import { onForeground } from '../lifecycle/index'
import { platform } from '../platform/index'
import { previewBuild } from '../environment/index'

export interface GameSaveOptions<T extends object> {
  gameId: string
  name?: string
  /** Stable profile name, independent of the platform's owner check. */
  profile?: string
  defaults: T
  version?: number
  valid?: (data: unknown) => data is T
  migrate?: Record<number, (data: unknown) => unknown>
  cloud?: (DatabaseConfig & { mode?: 'database' }) | (CloudConfig & { mode: 'server' })
  autosaveMs?: number
  syncIntervalMs?: number
  onError?: (error: unknown) => void
  onRestore?: (data: T) => void
  store?: Store
  clock?: Clock
}

type State<T> = { data: T; revision: number; pending: boolean }
type Payload = { version: number; data: unknown }

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}
// Only these patches have exactly the same values and keys after a JSON round trip.
function primitivePatch(patch: object) {
  return (
    !Object.getOwnPropertySymbols(patch).length &&
    Object.values(patch).every(
      (v) =>
        v === null ||
        typeof v === 'string' ||
        typeof v === 'boolean' ||
        (Number.isFinite(v) && !Object.is(v, -0)),
    )
  )
}
function applyPatch<T extends object>(current: T, delta: Partial<T>, custom: boolean): T {
  // Root serialization needs the merged object. Custom validators need a detached snapshot.
  if (custom || typeof (delta as { toJSON?: unknown }).toJSON === 'function')
    return copy({ ...current, ...delta })
  if (primitivePatch(delta)) return { ...current, ...delta }
  // Untouched branches are private JSON. Normalize only the replacement fields, keeping
  // the field names seen by nested toJSON hooks and removing keys omitted by JSON.
  const fields = copy(delta)
  const data = { ...current, ...fields }
  for (const key of Object.keys(delta))
    if (!Object.prototype.hasOwnProperty.call(fields, key)) delete data[key as keyof T]
  return data
}
// A spread from an older config can leave both transports' fields on a typed object.
// Select once, before constructing either the local namespace or the remote client.
function cloudConfig(input: GameSaveOptions<object>['cloud']): CloudConfig | DatabaseConfig | undefined {
  if (!input || previewBuild || platform.target === 'web') return
  if (input.mode === 'server') {
    if ('collection' in input) throw Error('Invalid server cloud configuration: remove collection')
    return { env: input.env, service: input.service, path: input.path }
  }
  if (
    (input.mode !== undefined && input.mode !== 'database') ||
    !('collection' in input) ||
    'service' in input ||
    'path' in input
  )
    throw Error('Invalid database cloud configuration: use env and collection only')
  return { env: input.env, collection: input.collection }
}
// Database round trips may reorder object keys. Array positions remain meaningful.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]))
  if (!record(a) || !record(b)) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]))
  )
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const revision = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** One active instance per profile and slot. Local snapshots survive failed cloud requests. */
export function createGameSave<T extends object>(options: GameSaveOptions<T>) {
  const {
    gameId,
    name = 'progress',
    profile = 'default',
    version = 1,
    autosaveMs = 250,
    syncIntervalMs = 60000,
  } = options
  if (!name.trim() || !profile.trim()) throw Error('Missing save identity')
  if (!revision(autosaveMs) || !revision(syncIntervalMs) || !syncIntervalMs)
    throw Error('Invalid save interval')
  const defaults = copy(options.defaults)
  if (!record(defaults)) throw Error('Expected JSON object defaults')
  function valid(data: unknown): data is T {
    if (!record(data)) return false
    if (options.valid) return options.valid(data)
    return Object.keys(defaults).every((k) => {
      const v = defaults[k as keyof T]
      return (
        Object.prototype.hasOwnProperty.call(data, k) &&
        (v === null
          ? data[k] === null
          : data[k] !== null && typeof v === typeof data[k] && Array.isArray(v) === Array.isArray(data[k]))
      )
    })
  }
  if (!valid(defaults)) throw Error('Invalid defaults')
  const config = cloudConfig(options.cloud)
  const remote =
    config &&
    createCloudSave(
      config,
      (v): v is Payload => record(v) && revision(v.version) && v.version > 0 && record(v.data),
    )
  const key = JSON.stringify([gameId, profile, name])
  const namespace = config
    ? [
        platform.target,
        config.env,
        ...('collection' in config
          ? ['database', config.collection]
          : ['server', config.service, config.path]),
      ]
    : []
  const localKey = 'auto:' + JSON.stringify([name, profile, previewBuild, ...namespace])
  const migrations: Record<number, (v: unknown) => unknown> = {}
  for (const [from, step] of Object.entries(options.migrate ?? {})) {
    migrations[Number(from)] = (v) => {
      if (!record(v) || !revision(v.revision) || typeof v.pending !== 'boolean')
        throw Error('Invalid local save')
      const data = step(v.data)
      return {
        data: Number(from) + 1 === version && record(data) ? copy(data) : data,
        revision: v.revision,
        pending: !!remote,
      }
    }
  }
  const slot = createStorage(gameId, options.store).slot<State<T>>(localKey, {
    version,
    valid: (v): v is State<T> =>
      record(v) && revision(v.revision) && typeof v.pending === 'boolean' && valid(v.data),
    migrate: migrations,
  })
  function upgrade(payload: Payload) {
    if (payload.version > version) throw Error('Future cloud version')
    let data = payload.data
    for (let v = payload.version; v < version; v++) {
      const step = options.migrate?.[v]
      if (!step) throw Error('Missing cloud migration from ' + v)
      data = step(data)
    }
    const snapshot = record(data) ? copy(data) : data
    if (!valid(snapshot)) throw Error('Invalid cloud save')
    return snapshot
  }

  const scope = createScope(options.clock)
  let state: State<T> = { data: defaults, revision: 0, pending: false }
  let loaded = false,
    visible = true,
    dirty = false
  let cancelLocal: Release | undefined, cancelCloud: Release | undefined, unsubscribe: Release | undefined
  let flight: Promise<boolean> | undefined
  let opening = false
  let restore: State<T> | undefined
  let writing: 'local' | 'restore' | undefined
  let conflict: { data: T; revision: number; upgrade: boolean } | undefined
  let error: unknown
  let localError: unknown
  let retryMs = 0
  function ready(retry = false) {
    if (scope.disposed) throw Error('Save disposed')
    if (!loaded) throw Error('Load save first')
    if (restore && !retry) throw localError ?? Error('Save restore in progress')
  }
  function listen() {
    if (!unsubscribe && platform.supports('lifecycle')) unsubscribe = scope.own(onForeground(visibility))
  }
  function scheduleLocal() {
    if (dirty && visible && !cancelLocal && !scope.disposed)
      cancelLocal = scope.after(Math.max(autosaveMs || 250, retryMs), () => {
        try {
          flush()
        } catch (e) {
          options.onError?.(e)
        }
      })
  }
  function flush() {
    ready(true)
    if (writing) throw Error('Save write in progress')
    if (restore) return resume(restore)
    cancelLocal?.()
    cancelLocal = undefined
    if (!dirty) return false
    try {
      accept(state)
      return true
    } catch (e) {
      localError = e
      retryMs = Math.min(60000, retryMs ? retryMs * 2 : 1000)
      throw e
    } finally {
      scheduleLocal()
    }
  }
  function scheduleCloud() {
    if (remote && visible && !scope.disposed && !conflict && !restore && !cancelCloud)
      cancelCloud = scope.after(Math.max(syncIntervalMs, retryMs), () => {
        cancelCloud = undefined
        void background()
      })
  }
  function stopCloudTimer() {
    cancelCloud?.()
    cancelCloud = undefined
  }
  function update(patch: Partial<T>) {
    ready()
    // A store callback still sees the previous snapshot until the replacement commits.
    if (writing === 'restore') throw Error('Save restore in progress')
    // Evaluate getters once. Only the default validator may share untouched, private branches.
    const delta = { ...patch }
    const data = applyPatch(state.data, delta, !!options.valid)
    if (!valid(data)) throw Error('Invalid save update')
    if (same(state.data, data)) return
    state = { ...state, data, pending: !!remote }
    dirty = true
    if (!flight) scheduleCloud()
    if (!writing && (!autosaveMs || !visible)) flush()
    else scheduleLocal()
  }

  // Commit locally before publishing a restored snapshot.
  function write(next: State<T>) {
    if (writing) throw Error('Save write in progress')
    const previous = state
    writing = next.data === state.data ? 'local' : 'restore'
    try {
      slot.write(next)
    } finally {
      writing = undefined
    }
    localError = undefined
    retryMs = 0
    if (state !== previous) {
      // A store callback edited local progress. Acknowledge only the committed base.
      state = { ...state, revision: next.revision }
      return
    }
    state = next
    dirty = false
    cancelLocal?.()
    cancelLocal = undefined
  }
  function accept(next: State<T>) {
    write(next)
    if (dirty && (!autosaveMs || !visible)) {
      // Give immediate saves one more pass without recursing into a busy journal.
      write(state)
      if (dirty) throw Error('Save changed during write')
    }
  }
  // A verified cloud revision is the base for later edits even if its local journal write fails.
  function acknowledge(revision: number, pending: boolean) {
    state = { ...state, revision, pending }
    error = undefined
    dirty = true
    flush()
  }
  // A failed first restore has no local fallback. Keep the validated cloud snapshot for
  // an explicit retry, without retaining an abandoned load through timers or a subscription.
  function resume(next: State<T>) {
    const differs = !same(state.data, next.data)
    try {
      listen()
      accept(next)
    } catch (e) {
      localError = e
      const release = unsubscribe
      unsubscribe = undefined
      release?.()
      throw e
    }
    restore = undefined
    if (next.pending && !flight) scheduleCloud()
    if (differs) {
      try {
        options.onRestore?.(copy(next.data))
      } catch (e) {
        options.onError?.(e)
      }
    }
    return true
  }
  async function exchange() {
    if (!remote) return false
    const result = await remote.read(key)
    if (scope.disposed) return false
    if (result.found) {
      const data = upgrade(result.value)
      const newer = { data, revision: result.revision, upgrade: result.value.version < version }
      // An interrupted acknowledgement can be recovered without reapplying the edit.
      const advanced = result.revision > state.revision
      const differs = !same(state.data, data)
      // Pending edits require an unchanged base. A clean copy may only change at a new revision.
      if (result.revision < state.revision || (differs && (state.pending ? advanced : !advanced))) {
        conflict = newer
        throw new SaveConflict()
      }
      if (advanced || (!state.pending && newer.upgrade)) {
        const next = { data, revision: result.revision, pending: newer.upgrade }
        if (opening && !state.pending) {
          restore = next
          dirty = true
          flush()
        } else if (!differs) {
          acknowledge(result.revision, newer.upgrade)
        } else {
          accept(next)
          options.onRestore?.(copy(data))
        }
      }
    } else if (state.revision) {
      throw Error('Cloud save missing')
    }
    if (scope.disposed || !state.pending) return true
    const sent = state
    flush()
    const ack = await remote.write(key, { version, data: sent.data }, sent.revision).catch(async (e) => {
      if (e instanceof SaveConflict && !scope.disposed) {
        const latest = await remote.read(key)
        if (latest.found && !scope.disposed)
          conflict = {
            data: upgrade(latest.value),
            revision: latest.revision,
            upgrade: latest.value.version < version,
          }
      }
      throw e
    })
    if (scope.disposed) return false
    if (!ack.found || ack.value.version !== version || !same(ack.value.data, sent.data))
      throw Error('Unconfirmed save')
    // A second update may have arrived during the write. Never replace it with the response.
    acknowledge(ack.revision, !same(state.data, sent.data))
    return true
  }
  function sync(): Promise<boolean> {
    ready(true)
    stopCloudTimer()
    try {
      flush()
    } catch (e) {
      scheduleCloud()
      return Promise.reject(e)
    }
    if (conflict) return Promise.reject(new SaveConflict())
    if (flight) return flight
    flight = exchange()
      .then(
        (result) => {
          error = undefined
          if (!state.pending) stopCloudTimer()
          return result
        },
        (e) => {
          if (!restore && !(dirty && e === localError)) {
            error = e
            scheduleCloud()
          }
          throw e
        },
      )
      .finally(() => {
        flight = undefined
        if (state.pending) scheduleCloud()
      })
    return flight
  }
  async function background() {
    try {
      await sync()
    } catch (e) {
      if (!scope.disposed) options.onError?.(e)
    }
  }
  function visibility(shown: boolean) {
    if (visible === shown) return
    visible = shown
    if (!loaded || restore) return
    if (!shown) stopCloudTimer()
    // sync() flushes the local journal synchronously, even during another request.
    if (shown || dirty || state.pending) void background()
  }
  return {
    async load() {
      if (scope.disposed) throw Error('Save disposed')
      if (!loaded) {
        const saved = slot.read()
        listen()
        if (saved.found) state = saved.value
        loaded = true
        if (remote) {
          opening = !saved.found
          const initial = background()
          // Existing players can resume immediately even when the network is slow.
          if (opening) {
            try {
              await initial
            } finally {
              opening = false
            }
          }
        }
      } else if (flight) await flight.catch(() => {})
      else if (restore) flush()
      ready()
      return copy(state.data)
    },
    get data() {
      ready()
      return copy(state.data)
    },
    /** Read one own field. Objects and arrays are detached from the saved snapshot. */
    get<K extends keyof T>(key: K): T[K] {
      ready()
      if (!Object.prototype.hasOwnProperty.call(state.data, key)) return undefined as T[K]
      const value = state.data[key]
      return value !== null && typeof value === 'object' ? copy(value) : value
    },
    get dirty() {
      return dirty
    },
    get pending() {
      return state.pending
    },
    get error() {
      return localError ?? error
    },
    get conflict() {
      return conflict ? copy(conflict.data) : undefined
    },
    update,
    flush,
    sync,
    /** Explicitly select one whole snapshot. A newer competing write still fails the revision check. */
    resolve(choice: 'local' | 'cloud') {
      ready()
      if (!conflict) throw Error('No save conflict')
      if (choice !== 'local' && choice !== 'cloud') throw Error('Invalid conflict choice')
      accept({
        data: choice === 'local' ? state.data : conflict.data,
        revision: conflict.revision,
        pending: choice === 'local' || conflict.upgrade,
      })
      conflict = undefined
      error = undefined
      return sync()
    },
    dispose() {
      if (scope.disposed) return
      if (loaded) flush()
      if (dirty) throw Error('Save changed during disposal')
      scope.dispose()
    },
  }
}
