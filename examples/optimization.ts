import { Prefab, type Node } from 'cc'
import { createQuality } from '../modules/quality/index'
import { createAssets } from '../modules/asset/index'
import { createPrefabPool } from '../modules/prefab-pool/index'
import { warmup } from '../modules/warmup/index'
import { frameStats } from '../modules/metrics/index'
import { createTimings } from '../modules/timing/index'
import { createUI } from '../modules/ui/index'
import { createPages } from '../modules/pages/index'
import { createConfigSource, experimentGroup } from '../modules/experiments/index'
import { createAds, type AdsConfig, type AdDiagnostic } from '../modules/ads/index'

// Each instance belongs to one scene. Supply a Prefab under resources and its reset callback.
export function sceneBudget(root: Node, path: string, reset: (node: Node) => void, startupMs: number) {
  const assets = createAssets()
  const pages = createPages(root, 4)
  const pool = createPrefabPool({ load: () => assets.acquire(path, Prefab), capacity: 12, reset })
  const quality = createQuality({
    startupMs,
    onChange: (_, b) => {
      pages.trim(b.pages)
      pool.trim(Math.floor(b.poolScale * 12))
    },
  })
  const stats = frameStats(60)
  const times = createTimings()
  const stop = times.start('first-frame-assets')
  const jobs = warmup(
    Array.from({ length: Math.floor(12 * quality.budget.poolScale) }, (_, i) => ({
      group: 'scene',
      key: 'node-' + i,
      priority: 12 - i,
      run: async (cancelled) => {
        await pool.ready()
        if (!cancelled() && i < Math.floor(quality.budget.poolScale * 12)) await pool.prewarm(i + 1)
      },
    })),
    { perFrame: 2, concurrency: quality.budget.concurrency },
  )
  void jobs.done.then(stop)
  return {
    pool,
    quality,
    pages,
    stats,
    times,
    ready: jobs.done,
    // Call after sampling a full window of foreground frames targeting 60 FPS.
    report() {
      const frames = stats.read(),
        budget = stats.budget()
      stats.reset()
      quality.sample(frames)
      return { frames, budget, tier: quality.tier, pool: pool.stats(), stages: times.read() }
    },
    dispose() {
      jobs.cancel()
      quality.dispose()
      try {
        pages.dispose()
      } finally {
        try {
          pool.dispose()
        } finally {
          assets.dispose()
        }
      }
    },
  }
}

export function dialogs() {
  const ui = createUI()
  type Load = Parameters<typeof ui.open>[0]['load']
  return {
    reward: (load: Load) => ui.open({ key: 'reward', group: 'result', priority: 10, load }),
    retry: (load: Load) => ui.open({ key: 'retry', group: 'result', policy: 'exclusive', load }),
    leave: () => ui.closeGroup('result'),
    dispose: ui.dispose,
  }
}

export function rollout(fetch: () => Promise<unknown>, subject: string) {
  const source = createConfigSource({
    defaults: { percent: 0 },
    fetch,
    valid: (v): v is { percent: number } => {
      const n = (v as { percent?: number })?.percent
      return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100
    },
  })
  return async () => {
    const { version, data } = await source.refresh()
    return {
      version,
      group: experimentGroup('layout-v1', subject, [
        { name: 'new', weight: data.percent },
        { name: 'control', weight: 100 - data.percent },
      ]),
    }
  }
}

// The scene still verifies eligibility and grants only on completed.
export function observeRewards(config: AdsConfig, diagnostic: (event: AdDiagnostic) => void) {
  return createAds(config, { diagnostic })
}
