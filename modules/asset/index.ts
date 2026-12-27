import { assetManager, resources, Asset, AssetManager } from 'cc'
export interface Lease<T> {
  readonly value: T
  release(): void
}
export type AssetType<T extends Asset> = new (...args: any[]) => T
type Loader = <T extends Asset>(bundle: string, path: string, type: AssetType<T>) => Promise<T>
const loading = new Map<string, Promise<AssetManager.Bundle>>()
function bundle(name: string) {
  const cached = name === 'resources' ? resources : assetManager.getBundle(name)
  if (cached) return Promise.resolve(cached)
  let task = loading.get(name)
  if (!task) {
    task = new Promise<AssetManager.Bundle>((resolve, reject) =>
      assetManager.loadBundle(name, (err, result) => (err ? reject(err) : resolve(result))),
    ).finally(() => loading.delete(name))
    loading.set(name, task)
  }
  return task
}
const load: Loader = async (name, path, type) => {
  const b = await bundle(name)
  return new Promise((resolve, reject) =>
    b.load(path, type, (err, data) => (err ? reject(err) : resolve(data))),
  )
}

/** One owner per scene. Each lease pins its asset until release or scene disposal. */
export function createAssets(loader: Loader = load) {
  const pending = new Map<Function, Map<string, Promise<Asset>>>()
  const live = new Set<() => void>()
  let disposed = false
  return {
    async acquire<T extends Asset>(path: string, type: AssetType<T>, name = 'resources'): Promise<Lease<T>> {
      if (disposed) throw Error('Assets disposed')
      let queue = pending.get(type)
      if (!queue) pending.set(type, (queue = new Map()))
      const key = JSON.stringify([name, path])
      let task = queue.get(key)
      if (!task) {
        task = loader(name, path, type).finally(() => queue.delete(key))
        queue.set(key, task)
      }
      const value = (await task) as T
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
) {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw RangeError('Invalid concurrency')
  const failed: T[] = []
  let next = 0
  let running = 0
  async function start(item: T) {
    try {
      await load(item)
    } catch {
      failed.push(item)
    }
  }
  // Each load gets one completion callback, even when a sibling stalls.
  return new Promise<T[]>((resolve, reject) => {
    function fill() {
      try {
        while (next < items.length && running < (constrained() ? 1 : concurrency)) {
          running++
          void start(items[next++]).then(done)
        }
        if (!running) resolve(failed)
      } catch (error) {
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
