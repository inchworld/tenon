/**
 * @summary 分帧预热任务、并发/单帧数/超时与取消。
 * @keywords 预热 资源预热 预加载 分帧 preload
 * @limit 默认并发 3、每绘制间隔最多启动 3 项、单项 10 秒；超时释放调度名额但引擎加载可能继续；绑定前检查 cancelled。
 * @example examples/optimization.ts
 * @verify 分组取消、超时、整体 deadline、跨帧。
 */
import { director, Director } from 'cc'
import { realClock, type Clock } from '../core/index'

export type WarmupStatus = 'ready' | 'failed' | 'timeout' | 'cancelled'
export interface WarmupTask {
  key: string
  group?: string
  priority?: number
  run: (cancelled: () => boolean) => unknown
}
export interface WarmupResult {
  key: string
  group?: string
  status: WarmupStatus
  error?: unknown
}
function nextDraw(resume: () => void) {
  director.once(Director.EVENT_AFTER_DRAW, resume)
  return () => director.off(Director.EVENT_AFTER_DRAW, resume)
}
/** Run a finite batch. Timeouts retire the slot, late loaders must check cancelled before binding. */
export function warmup(
  tasks: readonly WarmupTask[],
  options: {
    concurrency?: number
    perFrame?: number
    deadlineMs?: number
    timeoutMs?: number
    clock?: Clock
    nextFrame?: (resume: () => void) => () => void
    progress?: (result: WarmupResult, finished: number, total: number) => void
  } = {},
) {
  const {
    concurrency = 3,
    perFrame = 3,
    timeoutMs = 10000,
    clock = realClock,
    nextFrame = nextDraw,
  } = options
  if (![concurrency, perFrame, timeoutMs].every((v) => Number.isSafeInteger(v) && v > 0))
    throw RangeError('Invalid warmup limits')
  if (
    options.deadlineMs !== undefined &&
    (!Number.isSafeInteger(options.deadlineMs) || options.deadlineMs <= 0)
  )
    throw Error('Invalid warmup deadline')
  let stopBatch: (() => void) | undefined
  const keys = new Set<string>()
  const jobs = tasks.map(({ key, group, priority = 0, run }) => {
    if (!key.trim() || keys.has(key) || !Number.isFinite(priority)) throw Error('Invalid warmup task: ' + key)
    keys.add(key)
    return {
      key,
      group,
      priority,
      run,
      started: false,
      result: undefined as WarmupResult | undefined,
      stop: undefined as (() => void) | undefined,
    }
  })
  const queue = jobs.slice().sort((a, b) => b.priority - a.priority)
  let resolve!: (results: WarmupResult[]) => void
  const done = new Promise<WarmupResult[]>((yes) => {
    resolve = yes
  })
  let running = 0,
    finished = 0,
    started = 0,
    cursor = 0,
    queued = false,
    frame: (() => void) | undefined
  function schedule() {
    if (queued) return
    queued = true
    void Promise.resolve().then(() => {
      queued = false
      pump()
    })
  }
  function finish(job: (typeof jobs)[number], status: WarmupStatus, error?: unknown) {
    if (job.result) return
    const result = (job.result = {
      key: job.key,
      group: job.group,
      status,
      ...(status === 'failed' ? { error } : {}),
    })
    if (job.started) running--
    finished++
    try {
      job.stop?.()
    } catch {
      /* Already settled. */
    }
    if (finished === jobs.length) {
      try {
        stopBatch?.()
        frame?.()
      } catch {
        /* Already settled. */
      }
      frame = undefined
      resolve(jobs.map((j) => j.result!))
    } else schedule()
    try {
      void Promise.resolve(options.progress?.({ ...result }, finished, jobs.length)).catch(() => {})
    } catch {
      /* Optional observer. */
    }
  }
  function start(job: (typeof jobs)[number]) {
    running++
    started++
    job.started = true
    try {
      job.stop = clock.after(timeoutMs, () => finish(job, 'timeout'))
      if (job.result) return
      const value = job.run(() => job.result?.status === 'cancelled' || job.result?.status === 'timeout')
      void Promise.resolve(value).then(
        () => finish(job, 'ready'),
        (err) => finish(job, 'failed', err),
      )
    } catch (err) {
      finish(job, 'failed', err)
    }
  }
  function pump() {
    if (finished === jobs.length) return
    while (cursor < queue.length && running < concurrency && started < perFrame) {
      const job = queue[cursor++]
      if (!job.result) start(job)
    }
    if (cursor < queue.length && started === perFrame && !frame && finished < jobs.length) {
      try {
        let resumed = false
        const stop = nextFrame(() => {
          if (resumed) return
          resumed = true
          started = 0
          frame = undefined
          schedule()
        })
        if (!resumed) frame = stop
      } catch (err) {
        for (const job of jobs) if (!job.started) finish(job, 'failed', err)
      }
    }
  }
  if (jobs.length && options.deadlineMs)
    stopBatch = clock.after(options.deadlineMs, () => {
      for (const job of jobs) finish(job, 'timeout')
    })
  if (jobs.length) schedule()
  else resolve([])
  return {
    done,
    cancel(group?: string) {
      for (const job of jobs) if (group === undefined || job.group === group) finish(job, 'cancelled')
    },
  }
}
