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
