/** Milliseconds per frame. Percentile bins saturate at 500 ms. */
export function frameStats() {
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
    reset() {
      count = total = slow = worst = draws = peakTextureBytes = 0
      bins.fill(0)
    },
  }
}
