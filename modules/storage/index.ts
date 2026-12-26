import { driver } from './driver'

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
    function current() {
      const active = store.get(key),
        previous = store.get(backup),
        draft = store.get(pending)
      const rows = [decode(active), decode(previous)]

      for (const [i, row] of rows.entries()) {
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
      if (draft !== null) throw Error(key + ': interrupted first write, inspect candidate')
      return null
    }
    function verified(k: string, raw: string) {
      store.set(k, raw)
      if (store.get(k) !== raw) throw Error(k + ': write verification failed')
    }
    function commit(value: T, old: ReturnType<typeof current>) {
      decode(store.get(pending))
      const raw = JSON.stringify({ version: schema.version, value })
      const row = decode(raw)
      if (!row || !schema.valid(row.value)) throw Error(key + ': invalid value')
      if (old?.raw === raw && !old.recovered && !old.interrupted) return
      verified(pending, raw)
      if (old && !old.recovered) verified(backup, old.raw)
      verified(key, raw)
      store.remove(pending)
    }
    // Resolve without committing. A write before the first read must not mask a broken migration.
    function resolve() {
      const old = current()
      if (old) return { old, value: old.value }
      const legacy = schema.legacy
      if (!legacy) return
      const raw = store.get(legacy.key)
      if (raw === null) return
      const value = legacy.decode(raw)
      if (!schema.valid(value)) throw Error(key + ': invalid legacy save')
      return { old, value }
    }
    return {
      read(): Snapshot<T> {
        const saved = resolve()
        if (!saved) return { found: false }
        const { old, value } = saved
        if (old?.version !== schema.version) commit(value, old)
        return {
          found: true,
          value,
          recovered: old?.recovered ?? false,
          interrupted: old?.interrupted ?? false,
        }
      },
      /** Validate any previous format before replacing it, even without a prior read. */
      write(value: T) {
        commit(value, resolve()?.old ?? null)
      },
    }
  }
  return { slot }
}
