/**
 * @summary 版本化 JSON 存档槽、legacy 导入、单写入方 journal 与分块槽。
 * @keywords 存档 本地保存 迁移 持久化 分块
 * @limit 每槽一个写入方；defer 提交前 read 读持久化；writeAsync/flushAsync 不可重叠；partitions 页名稳定且整批发布。
 * @example examples/settings.ts
 * @verify 损坏恢复、未来版本、候选/备份/中断、迁移、跨帧、单页更新。
 */
import { driver, frame } from './driver'
import { openPartitions, type PartitionSchema } from './partitions'
export type { PartitionSchema } from './partitions'

// A hidden page may stop receiving frames. Keep a timer fallback for that case.
function nextFrame() {
  return new Promise<void>((resume) => {
    const timer = setTimeout(resume, frame ? 100 : 16)
    frame?.(() => {
      clearTimeout(timer)
      resume()
    })
  })
}

export const rawStore: Store = driver
export interface Store {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}
/** JSON data only. Migrations are keyed by source version, starting at 1. */
export interface Schema<T> {
  version: number
  valid(value: unknown): value is T
  /** Decode on first read or write while pristine. Keep the original key for rollback. */
  legacy?: { key: string; decode(raw: string): unknown }
  migrate?: Record<number, (value: unknown) => unknown>
}
export type Snapshot<T> =
  | { found: false }
  | {
      found: true
      value: T
      recovered: boolean
      interrupted: boolean
    }

function parse(raw: string | null, version: number, key: string) {
  if (raw === null) return null
  let row
  try {
    row = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Number.isSafeInteger(row?.version) || row.version < 1) return null
  if (row.version > version) throw Error(key + ': future version ' + row.version)
  return 'value' in row ? { version: Number(row.version), value: row.value as unknown } : null
}

/** Single writer. A committed active record wins over any interrupted candidate. */
export function createStorage(gameId: string, store: Store = driver) {
  if (!gameId.trim()) throw Error('Missing game ID')
  function slot<T>(name: string, schema: Schema<T>) {
    if (!Number.isSafeInteger(schema.version) || schema.version < 1) throw Error('Invalid version')
    const key = 'tenon:' + encodeURIComponent(gameId) + ':' + encodeURIComponent(name)
    const backup = key + ':backup',
      pending = key + ':candidate'
    const decode = (raw: string | null) => parse(raw, schema.version, key)
    // Cache validated bytes, never a mutable value returned to the game. Recheck all
    // three keys so another slot, a failed write or a restored save invalidates the fast path.
    let verifiedActive: string | null = null
    let checkedBackup: string | null = null
    let cacheVersion = schema.version
    // Only this writer can recheck a first candidate after a failed readback.
    let first: { raw: string; legacy: string | null; legacyKey?: string; publishing: boolean } | undefined
    let queued: { snapshot: () => T } | undefined
    let inFlight: symbol | undefined
    let busy = false
    // Hold the slot only during synchronous work. A pause still permits a foreground flush.
    function exclusive<R>(run: () => R): R {
      if (busy) throw Error(key + ': save in progress')
      busy = true
      try {
        return run()
      } finally {
        busy = false
      }
    }
    function inspect() {
      if (cacheVersion !== schema.version) {
        verifiedActive = checkedBackup = null
        first = undefined
        cacheVersion = schema.version
      }
      const active = store.get(key),
        previous = store.get(backup),
        draft = store.get(pending)
      const legacy =
        active === null && previous === null && (draft === null || first) && schema.legacy
          ? store.get(schema.legacy.key)
          : null
      if (first) {
        // The active set may have succeeded even when its readback threw.
        if (first.publishing && active === first.raw && previous === null && draft === first.raw)
          first = undefined
        else if (
          active !== null ||
          previous !== null ||
          draft !== first.raw ||
          legacy !== first.legacy ||
          schema.legacy?.key !== first.legacyKey
        )
          throw Error(key + ': records changed after interrupted first write')
      }
      return { active, previous, draft, legacy }
    }
    type Records = ReturnType<typeof inspect>
    function current({ active, previous, draft, legacy }: Records) {
      const primary = decode(active)
      // A failed publish can leave identical records. The primary already checked
      // their version, but a fallback must still get a fresh value for validation.
      const fallback = previous === checkedBackup || previous === active ? undefined : decode(previous)
      checkedBackup = previous
      for (let i = 0; i < 2; i++) {
        const row = i ? (fallback === undefined ? decode(previous) : fallback) : primary
        if (!row) continue
        let value = row.value
        for (let v = row.version; v < schema.version; v++) {
          const step = schema.migrate?.[v]
          if (!step) throw Error(key + ': missing migration from ' + v)
          value = step(value)
        }
        if (!schema.valid(value)) {
          if (row.version !== schema.version) throw Error(key + ': invalid migration')
          continue
        }
        return {
          version: row.version,
          value,
          raw: i ? previous! : active!,
          recovered: i > 0,
          interrupted: draft !== null,
        }
      }
      if (active !== null || previous !== null) throw Error(key + ': corrupt save')
      if (draft !== null && (!first || legacy === null))
        throw Error(key + ': interrupted first write, inspect candidate')
      return null
    }
    function verified(k: string, raw: string, existing?: string | null, initial?: Records) {
      // A failed publish may have already staged these bytes. Still check them here,
      // even after a synchronous validator or another journal step ran.
      if (existing !== raw) store.set(k, raw)
      // A thrown get leaves the outcome unknown. A definite mismatch grants no ownership.
      const prior = first
      if (initial) first = { raw, legacy: initial.legacy, legacyKey: schema.legacy?.key, publishing: false }
      if (store.get(k) !== raw) {
        if (initial) first = prior
        throw Error(k + ': write verification failed')
      }
    }
    type Previous = { raw: string; recovered: boolean } | null
    const encode = (value: T) => JSON.stringify({ version: schema.version, value })
    function validate(raw: string, draft: string | null) {
      // A different candidate still needs its own future-version check.
      if (draft !== raw) decode(draft)
      const row = decode(raw)
      if (!row || !schema.valid(row.value)) throw Error(key + ': invalid value')
    }
    // Both paths run exactly the same journal. Yield only at verified boundaries.
    function* commit(raw: string, state: Records, old: Previous) {
      if (old?.raw === raw && !old.recovered && (state.draft === null || state.draft === raw)) {
        // Publication succeeded even if cleanup failed. Keep the previous generation as backup.
        if (state.draft !== null) {
          decode(state.draft)
          store.remove(pending)
        }
        return
      }
      validate(raw, state.draft)
      yield
      if (old || state.draft !== raw) verified(pending, raw, state.draft, old ? undefined : state)
      state.draft = raw
      // A pristine slot has no committed fallback. Never suspend it with only a candidate.
      if (old) yield
      else if (first) first.publishing = true
      if (old && !old.recovered) {
        verified(backup, old.raw, state.previous)
        state.previous = checkedBackup = old.raw
        yield
      }
      verified(key, raw)
      first = undefined
      store.remove(pending)
      verifiedActive = raw
    }
    function commitNow(value: T, state: Records, old: Previous) {
      const steps = commit(encode(value), state, old)
      while (!steps.next().done) {
        // Synchronous writes and read-time migrations never give up the thread.
      }
      inFlight = undefined
    }
    // Resolve without committing. A write before the first read must not mask a broken migration.
    function resolve(state: Records) {
      const old = current(state)
      if (old) return { old, value: old.value }
      const legacy = schema.legacy
      if (!legacy) return
      const raw = state.legacy
      if (raw === null) return
      const value = legacy.decode(raw)
      if (!schema.valid(value)) throw Error(key + ': invalid legacy save')
      // A retried import may only publish the same decoded bytes. Never read an ordinary draft.
      if (first && encode(value) !== first.raw)
        throw Error(key + ': interrupted first write, inspect candidate')
      return { old, value }
    }
    function prior(state: Records): Previous {
      // inspect() already matched this writer's candidate and checked the original legacy input.
      if (first) return null
      return state.active !== null && state.active === verifiedActive && state.previous === checkedBackup
        ? { raw: state.active, recovered: false }
        : (resolve(state)?.old ?? null)
    }
    function saveNow(snapshot: () => T) {
      exclusive(() => {
        const job = queued
        const value = snapshot()
        const state = inspect()
        commitNow(value, state, prior(state))
        if (job === queued) queued = undefined
      })
    }
    async function saveAsync(snapshot: () => T, pause: () => Promise<void> = nextFrame) {
      if (inFlight || busy) throw Error(key + ': save in progress')
      const token = (inFlight = Symbol())
      const job = queued
      const version = schema.version
      try {
        const { state, raw } = exclusive(() => ({ state: inspect(), raw: encode(snapshot()) }))
        let steps: ReturnType<typeof commit> | undefined
        function advance() {
          const now = inspect()
          if (
            token !== inFlight ||
            version !== schema.version ||
            now.active !== state.active ||
            now.previous !== state.previous ||
            now.draft !== state.draft ||
            now.legacy !== state.legacy
          )
            throw Error(key + ': save changed during asynchronous write')
          steps ??= commit(raw, state, prior(state))
          return steps.next().done
        }
        do {
          await pause()
        } while (!exclusive(advance))
        if (job === queued) queued = undefined
      } finally {
        if (token === inFlight) inFlight = undefined
      }
    }
    function read(nested: boolean): Snapshot<T> {
      const state = inspect()
      const saved = resolve(state)
      if (!saved) return { found: false }
      const { old, value } = saved
      if (old?.version !== schema.version) {
        if (nested) throw Error(key + ': save in progress')
        commitNow(value, state, old)
      } else if (!old.recovered) verifiedActive = old.raw
      return {
        found: true,
        value,
        recovered: old?.recovered ?? false,
        interrupted: old?.interrupted ?? false,
      }
    }
    return {
      read() {
        return busy ? read(true) : exclusive(() => read(false))
      },
      /** Validate any previous format before replacing it, even without a prior read. */
      write(value: T) {
        saveNow(() => value)
      },
      /** Snapshot at invocation. A synchronous save takes precedence over a suspended write. */
      writeAsync(value: T, pause?: () => Promise<void>) {
        return saveAsync(() => value, pause)
      },
      /** Last supplier wins. read() stays committed until flush() or flushAsync() commits. */
      defer(snapshot: () => T) {
        queued = { snapshot }
      },
      get dirty() {
        return queued !== undefined
      },
      /** A failed flush keeps the pending supplier for retry. */
      flush() {
        if (!queued) return false
        saveNow(queued.snapshot)
        return true
      },
      async flushAsync(pause?: () => Promise<void>) {
        if (!queued) return false
        await saveAsync(queued.snapshot, pause)
        return true
      },
    }
  }
  function partitioned<T>(name: string, schema: PartitionSchema<T>) {
    const prefix = 'tenon:' + encodeURIComponent(gameId) + ':' + encodeURIComponent(name) + ':parts:'
    return openPartitions(prefix, store, schema, nextFrame)
  }
  return { slot, partitioned }
}
