/**
 * @summary 启动里程碑与并发阶段计时。
 * @keywords 计时 耗时 启动性能
 * @limit 同名 mark 只记首次；reset 使未完成计时失效；相对毫秒依赖同一时钟。
 * @example examples/runtime.ts
 * @verify mark/read、interrupt、timing 重叠/reset。
 */
/** Relative scene milestones. Pass a launch timestamp in the same clock domain if available. */
export function createStartup(now: () => number = Date.now, start = now()) {
  const marks = new Map<string, number>()
  let interrupted = false
  return {
    mark(name: string) {
      if (!name.trim() || marks.has(name)) return false
      const elapsed = now() - start
      if (!Number.isFinite(elapsed) || elapsed < 0) return false
      marks.set(name, elapsed)
      return true
    },
    interrupt() {
      interrupted = true
    },
    read() {
      return { interrupted, marks: Array.from(marks, ([name, ms]) => ({ name, ms })) }
    },
  }
}

/** Concurrent spans can share a name. No per-event history is retained. */
export function createTimings(now: () => number = Date.now) {
  const stats = new Map<string, { count: number; totalMs: number; worstMs: number }>()
  let generation = 0
  return {
    start(name: string) {
      const begin = now(),
        current = generation
      let ended = false
      return () => {
        if (ended || current !== generation) return
        ended = true
        const ms = Math.max(0, now() - begin)
        if (!Number.isFinite(ms)) return
        const entry = stats.get(name) ?? { count: 0, totalMs: 0, worstMs: 0 }
        entry.count++
        entry.totalMs += ms
        entry.worstMs = Math.max(entry.worstMs, ms)
        stats.set(name, entry)
        return ms
      }
    },
    read() {
      return Array.from(stats, ([name, s]) => ({ name, ...s, meanMs: s.totalMs / s.count }))
    },
    reset() {
      generation++
      stats.clear()
    },
  }
}
