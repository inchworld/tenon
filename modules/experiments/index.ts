/**
 * @summary 版本化配置回退、有限重试与稳定实验分组。
 * @keywords 实验 分组 配置 AB
 * @limit 配置版本递增且同版本需序列化一致、有效期不缩短；默认超时 5 秒；重试最多 5 次；实验 stage 只在 beginRound 生效，disable 后需更高版本恢复。
 * @example examples/optimization.ts
 * @verify 缓存/default 回退、回滚拒绝、分组稳定、曝光去重、错误码。
 */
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
export type ConfigReason = 'accepted' | 'timeout' | 'fetch' | 'invalid' | 'expired' | 'rollback' | 'conflict'
export interface ConfigDecision {
  source: ConfigSelection<unknown>['source']
  version: number
  reason: ConfigReason
  attempts: number
  cacheError?: 'read' | 'write'
}
/** JSON only. Use one instance per environment/key. No network or persistence without injection. */
export function createConfigSource<T>(options: {
  defaults: T
  valid: (data: unknown) => data is T
  fetch: () => Promise<unknown>
  cache?: { read(): unknown; write(value: ConfigVersion<T>): void }
  timeoutMs?: number
  /** Bounded delays after transient failures. No retries by default. */
  retryDelaysMs?: readonly number[]
  onDecision?: (decision: ConfigDecision) => void
  clock?: Clock
  now?: () => number
}) {
  const { now = Date.now, clock = realClock, timeoutMs = 5000, valid, cache } = options
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw Error('Invalid config timeout')
  const delays = Array.from(options.retryDelaysMs ?? [])
  if (delays.length > 5 || delays.some((d) => !Number.isSafeInteger(d) || d < 0 || d > 60000))
    throw Error('Invalid retry delays')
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
    let cacheError: ConfigDecision['cacheError']
    if (!last && cache)
      try {
        const saved = cache.read()
        if (saved != null) last = parse(saved)
      } catch {
        cacheError = 'read'
      }
    let reason: ConfigReason = 'fetch',
      attempts = 0
    for (;;) {
      let cancel: (() => void) | undefined
      const timeout = Error('Config timeout')
      let raw: unknown
      attempts++
      try {
        const deadline = new Promise<never>((_, reject) => {
          cancel = clock.after(timeoutMs, () => reject(timeout))
        })
        raw = await Promise.race([deadline, Promise.resolve().then(() => options.fetch())])
      } catch (error) {
        reason = error === timeout ? 'timeout' : 'fetch'
        if (attempts > delays.length) break
        cancel?.()
        cancel = undefined
        await new Promise<void>((resume) => {
          let off: (() => void) | undefined
          off = clock.after(delays[attempts - 1], () => {
            off?.()
            resume()
          })
        })
        continue
      } finally {
        cancel?.()
      }
      let row: ConfigVersion<T>
      try {
        row = parse(raw)
      } catch {
        reason = 'invalid'
        break
      }
      if (row.expiresAt <= now()) {
        reason = 'expired'
        break
      }
      if (last && row.version < last.version) {
        reason = 'rollback'
        break
      }
      if (
        last &&
        row.version === last.version &&
        (row.expiresAt < last.expiresAt || JSON.stringify(row.data) !== JSON.stringify(last.data))
      ) {
        reason = 'conflict'
        break
      }
      last = row
      reason = 'accepted'
      try {
        cache?.write(JSON.parse(JSON.stringify(row)))
      } catch {
        cacheError = 'write'
      }
      break
    }
    const selected = last && last.expiresAt > now() ? last : undefined
    const data = await loadConfig(async () => (selected ? selected.data : options.defaults), valid)
    const source: ConfigDecision['source'] = !selected
      ? 'default'
      : reason === 'accepted'
        ? 'remote'
        : 'cache'
    const version = selected?.version ?? 0
    try {
      void Promise.resolve(
        options.onDecision?.({ source, version, reason, attempts, ...(cacheError ? { cacheError } : {}) }),
      ).catch(() => {})
    } catch {}
    return { source, version, data }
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

/** One owner per experiment and subject. Stage only validated selections. */
export function createExperiment<T extends string>(options: {
  key: string
  subject: string
  control: T
  onExposure?: (event: { key: string; version: number; group: T }) => void
}) {
  const { key, subject, control } = options
  let staged: { version: number; group: T } = { version: 0, group: control },
    active = staged,
    exposed = -1,
    latest = 0
  return {
    stage(version: number, groups: readonly { name: T; weight: number }[]) {
      if (!Number.isSafeInteger(version) || version <= latest) return false
      const group = experimentGroup(key, subject, groups)
      latest = version
      staged = { version, group }
      return true
    },
    /** Emergency shutoff takes effect now. Only a newer version can enable the experiment again. */
    disable() {
      active = staged = { version: 0, group: control }
    },
    beginRound() {
      active = staged
      return active.group
    },
    get group() {
      return active.group
    },
    get version() {
      return active.version
    },
    expose() {
      if (!active.version || exposed === active.version) return false
      exposed = active.version
      try {
        void Promise.resolve(options.onExposure?.({ key, ...active })).catch(() => {})
      } catch {}
      return true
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
