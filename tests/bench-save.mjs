import { preview } from './preview.cjs'

// Measure work between yields separately from latency and actual animation frame gaps.
async function measure() {
  const { createStorage } = await System.import('chunks:///_virtual/tenon-api.ts')
  const items = []
  for (let i = 0, size = 0; size < 1024 * 1024; i++) {
    const item = { id: i, amount: i % 99, active: i % 7 === 0, quality: i % 6, level: 5 }
    items.push(item)
    size += JSON.stringify(item).length + 1
  }
  const value = { items, revision: 0 }
  const open = () =>
    createStorage('bench').slot('large', {
      version: 1,
      valid: (v) => Array.isArray(v.items) && Number.isSafeInteger(v.revision),
    })
  const frame = () => new Promise((resume) => requestAnimationFrame(() => resume(performance.now())))
  const key = 'tenon:bench:large'
  const rows = []
  for (const mode of ['sync', 'async']) {
    if (mode === 'async' && !open().writeAsync) continue
    for (const workload of ['first', 'warm', 'reopen']) {
      let slot = open()
      const peaks = [],
        gaps = [],
        times = []
      for (let i = 0; i < 37; i++) {
        if (workload === 'first') {
          for (const suffix of ['', ':backup', ':candidate']) localStorage.removeItem(key + suffix)
          slot = open()
        }
        if (workload === 'reopen') slot = open()
        value.revision++
        const start = await frame()
        let since = start,
          peak = 0,
          gap = 0
        const pause = async () => {
          peak = Math.max(peak, performance.now() - since)
          const next = await frame()
          gap = Math.max(gap, next - since)
          since = next
        }
        if (mode === 'async') await slot.writeAsync(value, pause)
        else slot.write(value)
        const elapsed = performance.now() - start
        await pause()
        if (i >= 6) {
          peaks.push(peak)
          gaps.push(gap)
          times.push(elapsed)
        }
      }
      const saved = open().read()
      if (!saved.found || saved.interrupted || saved.value.revision !== value.revision)
        throw Error('Save not committed')
      const p = (a, q) => +a.sort((x, y) => x - y)[Math.ceil(q * a.length) - 1].toFixed(2)
      rows.push({
        mode,
        workload,
        peak50: p(peaks, 0.5),
        peak95: p(peaks, 0.95),
        overBudget: peaks.filter((t) => t > 1000 / 60).length,
        gap50: p(gaps, 0.5),
        gap95: p(gaps, 0.95),
        elapsed50: p(times, 0.5),
        elapsed95: p(times, 0.95),
      })
    }
  }
  return { bytes: JSON.stringify(value).length, rows }
}

await preview(process.argv[2], async (page, browser) => {
  const { bytes, rows } = await page.evaluate(measure)
  console.log('Chromium', browser.version(), bytes, 'ASCII bytes, 31 samples per row, ms')
  console.table(rows)
})
