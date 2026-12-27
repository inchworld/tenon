import { preview } from './preview.cjs'

// Run the same workloads on old builds. Skip methods that were not shipped yet.
async function measure() {
  const { createGameSave, createStorage } = await System.import('chunks:///_virtual/tenon-api.ts')
  const frame = () => new Promise((done) => requestAnimationFrame(() => done(performance.now())))
  const items = Array.from({ length: 17160 }, (_, id) => ({
    id,
    amount: id % 99,
    active: id % 7 === 0,
    quality: id % 6,
    level: 5,
  }))
  const gameId = 'bench-progress'
  const reset = () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('tenon:' + gameId + ':')) localStorage.removeItem(k)
  }
  const rows = []
  async function time(name, run) {
    const peaks = [],
      times = []
    for (let i = 0; i < 37; i++) {
      const start = await frame()
      let since = start,
        peak = 0
      const pause = async () => {
        peak = Math.max(peak, performance.now() - since)
        since = await frame()
      }
      await run(pause)
      const end = performance.now()
      if (i >= 6) {
        times.push(end - start)
        peaks.push(Math.max(peak, end - since))
      }
    }
    const p = (values, q) => +values.sort((a, b) => a - b)[Math.ceil(q * values.length) - 1].toFixed(3)
    rows.push({
      name,
      peak50: p(peaks, 0.5),
      peak95: p(peaks, 0.95),
      overBudget: peaks.filter((n) => n > 1000 / 60).length,
      time50: p(times, 0.5),
      time95: p(times, 0.95),
    })
  }
  // Identical final value and one real localStorage commit for every batch.
  const defaults = { level: 1, hints: 0, sound: true, items: items.slice(0, 512) }
  const valid = (v) => Number.isSafeInteger(v?.level) && v.level > 0 && Array.isArray(v.items)
  for (const custom of [false, true]) {
    for (const kind of ['snapshot', 'field', 'batch']) {
      reset()
      const options = { gameId, defaults, valid: custom ? valid : undefined }
      const save = createGameSave(options)
      if (kind === 'field' && !save.get) continue
      await save.load()
      const level = kind === 'snapshot' || !save.get ? () => save.data.level : () => save.get('level')
      const delta = kind === 'batch' ? 100 : 1
      await time(kind + (custom ? ' + valid' : ''), () => {
        for (let i = 0; i < 100; i += delta) save.update({ level: level() + delta })
        if (!save.flush()) throw Error('Missing commit')
      })
      save.dispose()
      const reopened = createGameSave(options)
      const saved = await reopened.load()
      reopened.dispose()
      if (saved.level !== 3701 || saved.items.length !== 512) throw Error('Stale progress')
    }
  }
  reset()
  const open = () => createStorage(gameId).partitioned('bag', { version: 1, valid: Array.isArray })
  const warm = open()
  for (let i = 0; i < items.length; i += 512) warm.set(String(i / 512), items.slice(i, i + 512))
  await warm.flushAsync()
  for (const kind of ['open', 'reuse', 'open sliced', 'reuse sliced']) {
    const sliced = kind.endsWith('sliced')
    if (sliced && !warm.readAsync) continue
    let result
    await time(kind, async (pause) => {
      const slot = kind.startsWith('open') ? open() : warm
      result = sliced ? await slot.readAsync(pause) : slot.read()
      if (!result.found || result.recovered || result.interrupted || result.value.size !== 34)
        throw Error('Incomplete read')
    })
    if (JSON.stringify(Array.from(result.value.values()).flat()) !== JSON.stringify(items))
      throw Error('Incorrect inventory')
  }
  reset()
  return {
    progressBytes: JSON.stringify(defaults).length,
    inventoryBytes: JSON.stringify(items).length,
    rows,
  }
}

await preview(process.argv[2], async (page, browser) => {
  const result = await page.evaluate(measure)
  if (process.argv.includes('--json')) console.log(JSON.stringify({ browser: browser.version(), ...result }))
  else {
    console.log('Chromium', browser.version(), '31 samples per row, ms')
    console.log('Progress', result.progressBytes, 'bytes, inventory', result.inventoryBytes, 'bytes')
    console.table(result.rows)
  }
})
