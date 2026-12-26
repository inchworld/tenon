import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { runtime, deferred, memory } from './runtime.mjs'

// Also runs inside the Creator page. No external closures or absolute timing thresholds.
async function measure(api) {
  const web = !api
  if (web) api = await System.import('chunks:///_virtual/tenon-api.ts')
  const ms = {}
  function time(name, run, iterations = 1, unit = 1) {
    const samples = []
    for (let i = 0; i < 37; i++) {
      const start = performance.now()
      for (let j = 0; j < iterations; j++) run(j)
      if (i >= 6) samples.push(((performance.now() - start) * unit) / iterations)
    }
    samples.sort((a, b) => a - b)
    const p = (q) => +samples[Math.ceil(q * samples.length) - 1].toFixed(4)
    ms[name] = { median: p(0.5), p95: p(0.95) }
  }
  let check = 0
  for (const listeners of [1, 10, 100]) {
    const bus = api.createEvents()
    for (let i = 0; i < listeners; i++) bus.on('step', (n) => (check += n))
    time('1000 emits x ' + listeners, (i) => bus.emit('step', i), 10000, 1000)
  }
  if (web) time('100 deviceInfo', () => (check += api.deviceInfo().windowWidth), 1000, 100)
  if (!check) throw Error('No events delivered')
  const slot = api.createStorage('bench').slot('inventory', {
    version: 1,
    valid: (v) => Array.isArray(v.items),
  })
  for (const kb of [64, 256, 512, 1024]) {
    const items = []
    for (let i = 0, size = 0; size < kb * 1024; i++) {
      const item = { id: i, amount: i % 99, active: i % 7 === 0, quality: i % 6, level: 5 }
      items.push(item)
      size += JSON.stringify(item).length + 1
    }
    const value = { items, revision: 0 }
    const write = () => {
      value.revision++
      slot.write(value)
    }
    time(kb + ' KiB write', write)
    time(kb + ' KiB same', () => slot.write(value))
    time(kb + ' KiB read', () => slot.read())
    if (kb === 64) {
      time('10 immediate writes', () => {
        for (let j = 0; j < 10; j++) write()
      })
      if (slot.defer)
        time('10 changes + flush', () => {
          for (let j = 0; j < 10; j++) {
            value.revision++
            slot.defer(() => value)
          }
          slot.flush()
        })
    }
    if (slot.read().value.revision !== value.revision) throw Error('Wrong final revision')
  }
  return ms
}

async function stall(preload, count) {
  const gate = deferred()
  const items = Array.from({ length: count }, (_, i) => i)
  const heap = () => {
    global.gc()
    global.gc()
    return process.memoryUsage().heapUsed
  }
  let started = 0
  const initial = heap()
  const pending = preload(items, (i) => {
    started++
    return i === 0 ? gate.promise : Promise.resolve()
  })
  await tick()
  const delta = heap() - initial
  gate.resolve()
  assert.deepEqual(await pending, [])
  assert.equal(started, count)
  return Math.round(delta / 1024)
}

function calls() {
  let frameRequests = 0,
    volumeWrites = 0,
    livePages = 0
  const cc = {
    game: { frameRate: 60 },
    instantiate: () => {
      livePages++
      return {
        isValid: true,
        removeFromParent() {},
        destroy() {
          livePages--
        },
      }
    },
  }
  const use = runtime('wechat', {
    cc,
    wx: {
      setPreferredFramesPerSecond() {
        frameRequests++
      },
    },
  })
  const { applyFrameRate } = use('performance')
  const music = {
    set volume(v) {
      volumeWrites++
    },
  }
  const audio = use('audio').createAudio(music, {}, {}, () => () => {})
  applyFrameRate(60)
  frameRequests = volumeWrites = 0
  for (let i = 0; i < 600; i++) {
    applyFrameRate(60)
    audio.duck(1, 1 / 6)
  }
  audio.dispose()
  const pages = use('pages').createPages({ addChild() {} }, 3)
  for (let i = 0; i < 100; i++) pages.mount({}, () => {}, true)
  const retained = livePages
  pages.dispose()
  assert.equal(livePages, 0)
  return { frameRequests, volumeWrites, retained }
}

if (process.argv[2] === '--web') {
  const { preview } = await import('./preview.cjs')
  await preview(process.argv[3], async (page, browser) => {
    console.log('Chromium', browser.version(), 'localStorage, ms')
    console.table(await page.evaluate(measure))
  })
} else {
  assert(global.gc, 'Run npm run bench with Node 24')
  const use = runtime()
  const db = memory()
  console.log('Node', process.version, 'in-memory store, ms')
  console.table(
    await measure({
      ...use('core'),
      createStorage: (id) => use('storage').createStorage(id, db),
    }),
  )
  console.log(calls())
  const { preload } = use('asset')
  await stall(preload, 500)
  for (const n of [10000, 50000]) console.log('Stalled preload', n, 'heap delta KiB', await stall(preload, n))
}
