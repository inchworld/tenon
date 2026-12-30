/**
 * @summary Bundle 请求合并、资源租用与限并发预热。
 * @keywords 加载 资源 租用 bundle
 * @limit 默认单次超时 10 秒、最多额外重试 5 次；超时后旧请求不再共享；绑定前核对租用有效性。
 * @example examples/start.ts
 * @verify 超时、重试、共享释放、预加载并发/截止。
 */
import { realClock, type Clock } from '../core/index'
import { assetManager, resources, Asset, AssetManager } from 'cc'
export interface Lease<T> {
  readonly value: T
  release(): void
}
export type AssetType<T extends Asset> = new (...args: any[]) => T
type Loader = <T extends Asset>(bundle: string, path: string, type: AssetType<T>) => Promise<T>
const loading = new Map<string, Promise<AssetManager.Bundle>>()
// Publish the promise before invoking an engine or game loader. Either may
// synchronously request the same bundle or asset.
function shared<T>(tasks: Map<string, Promise<T>>, key: string, start: () => Promise<T>) {
  const pending = tasks.get(key)
  if (pending) return pending
  let resolve!: (value: Promise<T>) => void, reject!: (error: unknown) => void
  const task: Promise<T> = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  }).finally(() => {
    if (tasks.get(key) === task) tasks.delete(key)
  })
  tasks.set(key, task)
  try {
    resolve(start())
  } catch (error) {
    reject(error)
  }
  return task
}
function bundle(name: string) {
  if (name === 'resources') return Promise.resolve(resources)
  return shared(loading, name, () => {
    const cached = assetManager.getBundle(name)
    if (cached) return Promise.resolve(cached)
    return new Promise<AssetManager.Bundle>((resolve, reject) =>
      assetManager.loadBundle(name, (err, result) => (err ? reject(err) : resolve(result))),
    )
  })
}
export interface AssetOptions {
  /** Per attempt, including bundle loading. Zero disables the timer. */
  timeoutMs?: number
  retries?: number
  clock?: Clock
}

/** One owner per scene. A timed-out request is no longer eligible for sharing. */
export function createAssets(loader?: Loader, options: AssetOptions = {}) {
  const { timeoutMs = 10000, retries = 0, clock = realClock } = options
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 0 ||
    !Number.isSafeInteger(retries) ||
    retries < 0 ||
    retries > 5
  )
    throw Error('Invalid asset limits')
  const pendingStops = new Set<() => void>()
  async function request<T extends Asset>(name: string, path: string, type: AssetType<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (disposed) throw Error('Assets disposed')
      let expired = false,
        dependency: Promise<AssetManager.Bundle> | undefined
      let stop: (() => void) | undefined, abort: (() => void) | undefined
      try {
        return await new Promise<T>((resolve, reject) => {
          abort = () => {
            expired = true
            stop?.()
            reject(Error('Assets disposed'))
          }
          pendingStops.add(abort)
          if (timeoutMs)
            stop = clock.after(timeoutMs, () => {
              expired = true
              if (dependency && loading.get(name) === dependency) loading.delete(name)
              reject(Error('Asset timeout'))
            })
          if (expired) return
          if (loader) {
            void Promise.resolve(loader(name, path, type)).then(resolve, reject)
            return
          }
          dependency = bundle(name)
          void dependency
            .then((b) => {
              if (expired) return
              if (disposed) throw Error('Assets disposed')
              b.load(path, type, (err, data) => (err ? reject(err) : resolve(data)))
            })
            .catch(reject)
        })
      } catch (error) {
        if (attempt >= retries) throw error
      } finally {
        if (abort) pendingStops.delete(abort)
        stop?.()
      }
    }
  }
  const pending = new Map<Function, Map<string, Promise<Asset>>>()
  const live = new Set<() => void>()
  let disposed = false
  return {
    async acquire<T extends Asset>(path: string, type: AssetType<T>, name = 'resources'): Promise<Lease<T>> {
      if (disposed) throw Error('Assets disposed')
      let queue = pending.get(type)
      if (!queue) pending.set(type, (queue = new Map()))
      const key = JSON.stringify([name, path])
      const value = (await shared(queue, key, () => request(name, path, type))) as T
      value.addRef()
      const release = () => {
        if (live.delete(release)) value.decRef()
      }
      live.add(release)
      if (disposed) {
        release()
        throw Error('Assets disposed while loading')
      }
      return { value, release }
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const cancel of pendingStops) cancel()
      pendingStops.clear()
      const errors = []
      for (const release of live) {
        try {
          release()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length) throw errors[0]
    },
  }
}

/** Bounded warmup. Existing loads finish even when the limit falls. */
export async function preload<T>(
  items: readonly T[],
  load: (item: T) => Promise<unknown>,
  concurrency = 3,
  constrained = () => false,
  options: { deadlineMs?: number; clock?: Clock } = {},
) {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw RangeError('Invalid concurrency')
  const { deadlineMs, clock = realClock } = options
  if (deadlineMs !== undefined && (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0))
    throw Error('Invalid preload deadline')
  const failed: T[] = []
  let closed = false
  const completed = new Set<number>()
  let next = 0
  let running = 0
  async function start(i: number) {
    try {
      await load(items[i])
      if (deadlineMs && !closed) completed.add(i)
    } catch {
      if (!closed) failed.push(items[i])
    }
  }
  // Each load gets one completion callback, even when a sibling stalls.
  return new Promise<T[]>((resolve, reject) => {
    let stop: (() => void) | undefined
    stop = deadlineMs
      ? clock.after(deadlineMs, () => {
          closed = true
          stop?.()
          resolve(items.filter((_, i) => !completed.has(i)))
        })
      : undefined
    function fill() {
      if (closed) return
      try {
        while (next < items.length && running < (constrained() ? 1 : concurrency)) {
          running++
          void start(next++).then(done)
        }
        if (!running) {
          closed = true
          stop?.()
          resolve(failed)
        }
      } catch (error) {
        closed = true
        stop?.()
        next = items.length
        reject(error)
      }
    }
    function done() {
      running--
      fill()
    }
    fill()
  })
}
