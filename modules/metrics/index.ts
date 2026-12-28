/** Milliseconds per frame. Percentile bins saturate at 500 ms. */
export function frameStats(targetFps = 60) {
  if (!Number.isFinite(targetFps) || targetFps <= 0) throw RangeError('Invalid target FPS')
  let over = 0,
    streak = 0,
    longest = 0,
    above50 = 0,
    above100 = 0,
    above200 = 0
  // Allow half a millisecond for integer clocks.
  const limit = 1000 / targetFps + 0.5
  const bins = new Uint32Array(501)
  let count = 0,
    total = 0,
    worst = 0,
    slow = 0,
    draws = 0,
    peakTextureBytes = 0
  function percentile(q: number) {
    let remaining = Math.ceil(count * q)
    for (let i = 0; i < bins.length; i++) if ((remaining -= bins[i]) <= 0) return i
    return 500
  }
  return {
    sample(ms: number, drawCalls = 0, textureBytes = 0) {
      if (!Number.isFinite(ms) || ms < 0) return
      bins[Math.min(500, Math.round(ms))]++
      count++
      total += ms
      if (ms > 34) slow++
      if (ms > limit) {
        over++
        longest = Math.max(longest, ++streak)
      } else streak = 0
      if (ms > 50) above50++
      if (ms > 100) above100++
      if (ms > 200) above200++
      worst = Math.max(worst, ms)
      draws += drawCalls
      peakTextureBytes = Math.max(peakTextureBytes, textureBytes)
    },
    read() {
      return {
        count,
        slow,
        worst,
        p95: percentile(0.95),
        p99: percentile(0.99),
        fps: total ? (1000 * count) / total : 0,
        drawCalls: count ? draws / count : 0,
        peakTextureBytes,
      }
    },
    budget() {
      return { targetFps, over, longest, above50, above100, above200 }
    },
    reset() {
      over = streak = longest = above50 = above100 = above200 = 0
      count = total = slow = worst = draws = peakTextureBytes = 0
      bins.fill(0)
    },
  }
}
