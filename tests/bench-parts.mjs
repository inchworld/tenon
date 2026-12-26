import { preview } from './preview.cjs'

// Timed inside a real Creator build. The item updates are identical across page sizes.
// Start with a separate namespace. Never clear unrelated game records.
async function measure() {
  const { createStorage } = await System.import('chunks:///_virtual/tenon-api.ts')
  const rows = []
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())))
  let written = 0
  const store = {
    get: (k) => localStorage.getItem(k),
    set(k, v) {
      written += v.length
      localStorage.setItem(k, v)
    },
    remove: (k) => localStorage.removeItem(k),
  }
  const storage = createStorage('bench-parts', store)
  function reset() {
    for (const key of Object.keys(localStorage)) if (key.startsWith('tenon:bench-parts:')) store.remove(key)
  }
  const configs = [[0, false]]
  if (storage.partitioned) configs.push([256, false], [512, false], [1024, false], [512, true])
  for (const [size, compact] of configs) {
    const items = Array.from({ length: 17160 }, (_, id) => ({
      id,
      amount: id % 99,
      active: id % 7 === 0,
      quality: id % 6,
      level: 5,
    }))
    const encode = (page) =>
      compact
        ? page.map(({ id, amount, active, quality, level }) => [id, amount, active, quality, level])
        : page
    const open = () =>
      size
        ? storage.partitioned('bag', {
            version: 1,
            valid: (v, k) => (k === 'revision' ? Number.isSafeInteger(v) : Array.isArray(v)),
          })
        : storage.slot('bag', {
            version: 1,
            valid: (v) => Array.isArray(v.items) && Number.isSafeInteger(v.revision),
          })
    const pages = size ? Array.from({ length: Math.ceil(items.length / size) }, (_, i) => i) : []
    function read() {
      const saved = open().read()
      if (!saved.found || saved.interrupted || saved.recovered) throw Error('Incomplete save')
      if (!size) return saved.value
      const out = []
      for (const p of pages) {
        for (const v of saved.value.get(String(p))) {
          if (compact) {
            const [id, amount, active, quality, level] = v
            out.push({ id, amount, active, quality, level })
          } else out.push(v)
        }
      }
      return { items: out, revision: saved.value.get('revision') }
    }
    let revision = 0,
      slot
    for (const workload of ['first', 'one', 'spread', 'all', 'read']) {
      const peaks = [],
        gaps = [],
        times = [],
        bytes = []
      for (let i = 0; i < 37; i++) {
        if (workload === 'first') {
          reset()
          slot = open()
        }
        // Prepare game state outside the timer. Record exactly the indices edited.
        const touched = []
        if (workload !== 'read') {
          revision++
          if (workload === 'all') {
            for (const item of items) item.amount = (item.amount + 1) % 99
          } else {
            const count = workload === 'spread' ? 4 : 1
            for (let j = 0; j < count; j++) {
              const index = (i * 1297 + j * 4096) % items.length
              items[index].amount = (items[index].amount + 1) % 99
              touched.push(index)
            }
          }
        }
        written = 0
        const start = await frame()
        let since = start,
          peak = 0,
          gap = 0
        const pause = async () => {
          peak = Math.max(peak, performance.now() - since)
          const t = await frame()
          gap = Math.max(gap, t - since)
          since = t
        }
        if (workload === 'read') {
          if (read().revision !== revision) throw Error('Stale read')
        } else if (size) {
          const dirty =
            workload === 'all' || workload === 'first' ? pages : touched.map((i) => Math.floor(i / size))
          slot.set('revision', revision)
          for (const p of dirty) slot.defer(String(p), () => encode(items.slice(p * size, (p + 1) * size)))
          if (!(await slot.flushAsync(pause))) throw Error('No commit')
        } else await slot.writeAsync({ items, revision }, pause)
        const elapsed = performance.now() - start
        await pause()
        if (i >= 6) {
          peaks.push(peak)
          gaps.push(gap)
          times.push(elapsed)
          bytes.push(written)
        }
      }
      if (JSON.stringify(read()) !== JSON.stringify({ items, revision })) throw Error('Round trip failed')
      const p = (a, q = 0.5) => +a.sort((x, y) => x - y)[Math.ceil(q * a.length) - 1].toFixed(2)
      rows.push({
        mode: size ? (compact ? 'tuple ' : 'page ') + size : 'whole',
        workload,
        bytes: p(bytes),
        peak50: p(peaks),
        peak95: p(peaks, 0.95),
        overBudget: peaks.filter((t) => t > 1000 / 60).length,
        gap95: p(gaps, 0.95),
        time50: p(times),
        time95: p(times, 0.95),
      })
    }
  }
  reset()
  return rows
}
await preview(process.argv[2], async (page, browser) => {
  console.log('Chromium', browser.version(), '17160 items, 31 samples per row, ASCII bytes and ms')
  console.table(await page.evaluate(measure))
})
