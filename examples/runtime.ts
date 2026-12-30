import { createScheduler } from '../modules/scheduler/index'
import { createVirtualList } from '../modules/virtual-list/index'
import { createDiagnostics } from '../modules/diagnostics/index'
import { createStartup } from '../modules/timing/index'
import { createConfigSource, createExperiment } from '../modules/experiments/index'
import { createAssets, preload } from '../modules/asset/index'
import { warmup } from '../modules/warmup/index'
import { createQuality } from '../modules/quality/index'
import { createUI } from '../modules/ui/index'
import { AudioClip } from 'cc'

export function session() {
  const log = createDiagnostics({ capacity: 24, context: () => ({ version: '1.6.0' }) })
  const startup = createStartup()
  const jobs = createScheduler({ onError: () => log.record('idle', 'failed') })
  const quality = createQuality({
    pressureCooldownMs: 30000,
    onChange: (_, budget, reason) => {
      log.record('quality', reason)
    },
  })
  const assets = createAssets(undefined, { timeoutMs: 4000, retries: 1 })
  const ui = createUI({ timeoutMs: 7000, onFailure: (_, reason) => log.record('ui', reason) })
  const batch = warmup(
    [
      {
        key: 'tap',
        run: async (cancelled) => {
          const lease = await assets.acquire('audio/tap', AudioClip)
          if (cancelled()) lease.release()
        },
      },
    ],
    { deadlineMs: 9000 },
  )
  void batch.done.then(() => startup.mark('warm'))
  return {
    log,
    ui,
    startup,
    jobs,
    frame(dragging: boolean) {
      jobs.runFrame(quality.tier === 'low' ? 1 : 3, dragging ? 1 : 0)
    },
    preload: (keys: string[]) =>
      preload(
        keys,
        (key) => assets.acquire(key, AudioClip),
        quality.budget.concurrency,
        () => quality.tier === 'low',
        { deadlineMs: 15000 },
      ),
    dismiss: (key: string, fade: () => Promise<void>) => ui.closeAsync(key, fade),
    dispose() {
      batch.cancel()
      jobs.dispose()
      quality.dispose()
      try {
        ui.dispose()
      } finally {
        assets.dispose()
      }
    },
  }
}

export function catalog<T extends object>(
  create: () => T,
  reset: (item: T) => void,
  destroy: (item: T) => void,
  read: (index: number) => Promise<string>,
  show: (item: T, label: string) => void,
) {
  return createVirtualList({
    rowHeight: 80,
    columns: 4,
    bufferRows: 1,
    create,
    recycle: reset,
    destroy,
    bind(binding) {
      void read(binding.index).then(
        (label) => {
          if (binding.valid()) show(binding.item, label)
        },
        () => {},
      )
    },
  })
}

export function rollout(fetch: () => Promise<unknown>, subject: string) {
  const source = createConfigSource({
    defaults: { percent: 0 },
    fetch,
    retryDelaysMs: [300, 1200],
    valid: (v): v is { percent: number } => {
      const n = (v as { percent?: number })?.percent
      return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100
    },
    onDecision: (event) => console.info(event.reason),
  })
  const trial = createExperiment<'serial' | 'control'>({
    key: 'audio',
    subject,
    control: 'control',
    onExposure: console.info,
  })
  return {
    trial,
    async refresh() {
      const { data, version } = await source.refresh()
      if (!version) trial.disable()
      else
        trial.stage(version, [
          { name: 'serial', weight: data.percent },
          { name: 'control', weight: 100 - data.percent },
        ])
    },
  }
}
