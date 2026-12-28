import { loadConfig, type ReadonlyConfig } from '../config/index'
import { realClock, type Clock } from '../core/index'

export interface ConfigVersion<T> {
  version: number
  expiresAt: number
  data: T
}
export interface ConfigSelection<T> {
  source: 'remote' | 'cache' | 'default'
  version: number
  data: ReadonlyConfig<T>
}
/** JSON only. Use one instance per environment/key. No network or persistence without injection. */
export function createConfigSource<T>(options: {
  defaults: T
  valid: (data: unknown) => data is T
  fetch: () => Promise<unknown>
  cache?: { read(): unknown; write(value: ConfigVersion<T>): void }
  timeoutMs?: number
  clock?: Clock
  now?: () => number
}) {
  const { now = Date.now, clock = realClock, timeoutMs = 5000, valid, cache } = options
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw Error('Invalid config timeout')
  let last: ConfigVersion<T> | undefined, pending: Promise<ConfigSelection<T>> | undefined
  function parse(raw: unknown) {
    const row = JSON.parse(JSON.stringify(raw)) as ConfigVersion<T>
    if (
      !row ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      !Number.isSafeInteger(row.expiresAt) ||
      !valid(row.data)
    )
      throw Error('Invalid versioned config')
    return row
  }
  async function refresh(): Promise<ConfigSelection<T>> {
    if (!last && cache)
      try {
        last = parse(cache.read())
      } catch {
        /* Corrupt or absent cache. */
      }
    let source: ConfigSelection<T>['source'] = 'cache'
    let cancel: (() => void) | undefined
    try {
      const deadline = new Promise<never>((_, reject) => {
        cancel = clock.after(timeoutMs, () => reject(Error('Config timeout')))
      })
      const raw = await Promise.race([deadline, Promise.resolve().then(() => options.fetch())])
      const row = parse(raw)
      if (
        row.expiresAt > now() &&
        (!last ||
          row.version > last.version ||
          (row.version === last.version &&
            row.expiresAt >= last.expiresAt &&
            JSON.stringify(row.data) === JSON.stringify(last.data)))
      ) {
        last = row
        source = 'remote'
        try {
          cache?.write(JSON.parse(JSON.stringify(row)))
        } catch {
          /* A fresh value remains usable in memory. */
        }
      }
    } catch {
      /* Invalid, timed out or offline. */
    } finally {
      cancel?.()
    }
    const selected = last && last.expiresAt > now() ? last : undefined
    const data = await loadConfig(async () => (selected ? selected.data : options.defaults), valid)
    return { source: selected ? source : 'default', version: selected?.version ?? 0, data }
  }
  return {
    refresh() {
      return (pending ??= Promise.resolve()
        .then(refresh)
        .finally(() => {
          pending = undefined
        }))
    },
  }
}

/** Stable local assignment. Keep the key and ordered weights fixed for the life of an experiment. */
export function experimentGroup<T extends string>(
  key: string,
  subject: string,
  groups: readonly { name: T; weight: number }[],
): T {
  if (!key.trim() || !subject.trim()) throw Error('Missing experiment key or subject')
  const seen = new Set<string>()
  let total = 0
  for (const { name, weight } of groups) {
    if (!name.trim() || seen.has(name) || !Number.isSafeInteger(weight) || weight < 0)
      throw Error('Invalid experiment group')
    seen.add(name)
    total += weight
  }
  if (!Number.isSafeInteger(total) || !total) throw Error('Invalid total weight')
  const id = JSON.stringify([key, subject])
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d)
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b)
  let point = (((hash ^ (hash >>> 16)) >>> 0) / 4294967296) * total
  for (const { name, weight } of groups) {
    if (point < weight) return name
    point -= weight
  }
  throw Error('Invalid experiment weight')
}
