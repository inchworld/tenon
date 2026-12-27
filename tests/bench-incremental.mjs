import { preview } from './preview.cjs'

// Use identical workloads in both Creator builds. Keep checks and instrumentation
// outside timed spans where possible. Storage counts are UTF-16 code units.
async function measure(reverse) {
  const { createStorage, createGameSave } = await System.import('chunks:///_virtual/tenon-api.ts')
  const gameId = 'bench-incremental'
  const frame = () => new Promise((done) => requestAnimationFrame(() => done(performance.now())))
  const order = (values) => (reverse ? values.reverse() : values)
  function reset() {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('tenon:' + gameId + ':')) localStorage.removeItem(key)
  }
  const rows = []
  function stats(name, samples, extra = {}) {
    samples.sort((a, b) => a - b)
    const p = (q) => +samples[Math.ceil(q * samples.length) - 1].toFixed(3)
    rows.push({ name, n: samples.length, p50: p(0.5), p95: p(0.95), ...extra })
  }
  async function time(name, run, prepare, extra) {
    const samples = []
    for (let i = 0; i < 25; i++) {
      prepare?.(i)
      const start = await frame()
      run(i)
      const elapsed = performance.now() - start
      if (i >= 4) samples.push(elapsed)
    }
    stats(name, samples, extra?.())
  }
  let reads, writes, chars, written
  function clearCounts() {
    reads = writes = chars = written = 0
  }
  const counts = () => ({ reads, writes, chars, written })
  let interrupt = false
  const store = {
    get(key) {
      reads++
      const value = localStorage.getItem(key)
      chars += value?.length ?? 0
      return value
    },
    set(key, value) {
      if (interrupt && key === 'tenon:' + gameId + ':retry') throw Error('interrupted')
      writes++
      written += value.length
      localStorage.setItem(key, value)
    },
    remove: (key) => localStorage.removeItem(key),
  }
  const storage = createStorage(gameId, store)
  for (const count of order([32, 128, 512, 2048, 4096])) {
    reset()
    const open = () => storage.partitioned('bag', { version: 1, valid: (v) => typeof v === 'string' })
    const slot = open()
    const suffix = 'x'.repeat(1048576 / count - 3)
    const a = 'a' + suffix,
      b = 'b' + suffix
    for (let i = 0; i < count; i++) slot.set(String(i), a)
    slot.flush()
    await time(
      'edit ' + count,
      (i) => {
        slot.set('0', i % 2 ? a : b)
        if (!slot.flush()) throw Error('Skipped edit')
      },
      clearCounts,
      counts,
    )
    await time(
      'same ' + count,
      () => {
        slot.set('0', b)
        if (slot.flush() || slot.dirty) throw Error('Duplicate edit')
      },
      clearCounts,
      counts,
    )
    function check(result) {
      if (
        !result.found ||
        result.recovered ||
        result.interrupted ||
        result.value.size !== count ||
        result.value.get('0') !== b
      )
        throw Error('Incorrect save')
    }
    await time('open ' + count, () => check(open().read()))
    await time('reuse ' + count, () => check(slot.read()))
    const peaks = [],
      times = []
    let pauses
    for (let j = 0; j < 6; j++) {
      clearCounts()
      pauses = 0
      const start = await frame()
      let since = start,
        peak = 0
      const result = await slot.readAsync(async () => {
        peak = Math.max(peak, performance.now() - since)
        pauses++
        since = await frame()
      })
      const end = performance.now()
      check(result)
      if (j) {
        peaks.push(Math.max(peak, end - since))
        times.push(end - start)
      }
      for (let i = 1; i < count; i++)
        if (result.value.get(String(i)) !== a) throw Error('Unrelated page changed')
    }
    stats('slice peak ' + count, peaks)
    stats('slice time ' + count, times, { ...counts(), pauses })
  }

  for (const size of order([512, 4096, 16384])) {
    const items = Array.from({ length: size }, (_, id) => ({
      id,
      amount: id % 99,
      active: id % 7 === 0,
      quality: id % 6,
      level: 5,
    }))
    const defaults = { level: 1, position: { x: 1 }, items }
    for (const mode of ['scalar', 'object', 'custom']) {
      reset()
      const valid =
        mode === 'custom' ? (v) => Number.isInteger(v?.position?.x) && Array.isArray(v.items) : undefined
      const open = () => createGameSave({ gameId, defaults, valid })
      const save = open()
      await save.load()
      await time(
        mode + ' ' + size,
        () => {
          for (let i = 0; i < 10; i++) {
            if (mode === 'scalar') save.update({ level: save.get('level') + 1 })
            else save.update({ position: { x: save.get('position').x + 1 } })
          }
          if (!save.flush()) throw Error('Missing commit')
        },
        undefined,
        () => ({ bytes: JSON.stringify(defaults).length }),
      )
      save.dispose()
      const reopened = open()
      const data = await reopened.load()
      reopened.dispose()
      if (
        (mode === 'scalar' ? data.level : data.position.x) !== 251 ||
        JSON.stringify(data.items) !== JSON.stringify(items)
      )
        throw Error('Lost update')
    }
  }

  reset()
  const open = () => storage.slot('retry', { version: 1, valid: (v) => Number.isInteger(v?.n) })
  const slot = open()
  const blob = 's'.repeat(256 * 1024)
  slot.write({ n: -1, blob })
  function fail(i) {
    interrupt = true
    try {
      slot.write({ n: i, blob })
      throw Error('Missing interruption')
    } catch (error) {
      if (error.message !== 'interrupted') throw error
    } finally {
      interrupt = false
    }
    clearCounts()
  }
  await time('retry 256 KiB', (n) => slot.write({ n, blob }), fail, counts)
  const final = open().read()
  if (final.interrupted || final.value.n !== 24 || final.value.blob !== blob) throw Error('Retry failed')
  reset()
  return rows
}

const directory = process.argv.slice(2).find((s) => !s.startsWith('--'))
await preview(directory, async (page, browser) => {
  const rows = await page.evaluate(measure, process.argv.includes('--reverse'))
  if (process.argv.includes('--json')) console.log(JSON.stringify({ browser: browser.version(), rows }))
  else {
    console.log('Chromium', browser.version(), 'localStorage, ms')
    console.table(rows)
  }
})
