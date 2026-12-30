/**
 * @summary 按帧调用、带时间预算与优先级的 idle 调度。
 * @keywords 调度 分帧 空闲任务
 * @limit 耗时任务必须自行拆小步，调度器不能抢占同步执行；run 返回 false 下一帧继续；超期任务预算为零只执行一步。
 * @example examples/runtime.ts
 * @verify 预算、优先级、超期、cancel(group)、onError。
 */
export interface IdleJob {
  /** Return false to continue in the next frame. Synchronous steps cannot be preempted. */
  run: (remainingMs: number) => boolean | void
  priority?: number
  group?: string
  maxWaitMs?: number
}

/** The scene drives this once per eligible frame. No engine hooks or global timers. */
export function createScheduler(
  options: { now?: () => number; onError?: (error: unknown, group?: string) => void } = {},
) {
  const now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  type Job = Required<Pick<IdleJob, 'priority' | 'run'>> & {
    group?: string
    due: number
    wait: number
    order: number
  }
  const jobs = new Set<Job>()
  let disposed = false,
    busy = false,
    sequence = 0
  function schedule({ run, priority = 0, group, maxWaitMs }: IdleJob) {
    if (disposed) throw Error('Scheduler disposed')
    if (
      !Number.isFinite(priority) ||
      (maxWaitMs !== undefined && (!Number.isFinite(maxWaitMs) || maxWaitMs < 0))
    )
      throw Error('Invalid idle limits')
    const wait = maxWaitMs ?? Infinity
    const job = { run, priority, group, wait, due: now() + wait, order: sequence++ }
    jobs.add(job)
    return () => {
      jobs.delete(job)
    }
  }
  function runFrame(budgetMs: number, minPriority = -Infinity) {
    if (!Number.isFinite(budgetMs) || budgetMs < 0) throw Error('Invalid frame budget')
    if (busy || !jobs.size) return 0
    busy = true
    let count = 0
    try {
      const start = now()
      const list = Array.from(jobs).filter((j) => j.priority >= minPriority)
      list.sort(
        (a, b) =>
          Number(b.due <= start) - Number(a.due <= start) || b.priority - a.priority || a.order - b.order,
      )
      for (const job of list) {
        if (!jobs.has(job)) continue
        const left = budgetMs - Math.max(0, now() - start)
        // Permit at most one overdue step when no budget remains.
        if (left <= 0 && (count || job.due > start)) break
        count++
        try {
          if (job.run(Math.max(0, left)) === false) {
            job.order = sequence++
            job.due = now() + job.wait
          } else jobs.delete(job)
        } catch (error) {
          jobs.delete(job)
          try {
            options.onError?.(error, job.group)
          } catch {}
        }
      }
      return count
    } finally {
      busy = false
    }
  }
  return {
    schedule,
    runFrame,
    cancel(group: string) {
      for (const job of jobs) if (job.group === group) jobs.delete(job)
    },
    get count() {
      return jobs.size
    },
    dispose() {
      disposed = true
      jobs.clear()
    },
  }
}
