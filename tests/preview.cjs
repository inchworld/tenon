const { openBrowser } = require('../tools/test-browser.cjs')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const http = require('node:http')

async function checkMask(page) {
  const probe = await page.evaluateHandle(async () => {
    const { TenonView } = await System.import('chunks:///_virtual/tenon-api.ts')
    const { Node, UITransform, director, view } = await System.import('cc')
    const parent = director.getScene().getComponentInChildren(TenonView).node.parent
    function child(owner) {
      const node = new Node()
      node.layer = owner.layer
      owner.addChild(node)
      return node
    }
    const layer = child(parent)
    const size = layer.addComponent(UITransform)
    size.setContentSize(320, 640)
    const button = child(layer)
    button.addComponent(UITransform).setContentSize(640, 320)
    let taps = 0
    button.on(Node.EventType.TOUCH_END, () => taps++)
    const panel = new Node().addComponent(TenonView).panel({ popup: layer })
    const hide = panel.show('popup', true)
    size.setContentSize(640, 320)
    const { x, y } = layer.worldPosition
    const canvas = document.querySelector('canvas').getBoundingClientRect()
    const { width, height } = view.getVisibleSize()
    const points = [
      [0, 0],
      [-240, -100],
      [-240, 100],
      [240, -100],
      [240, 100],
    ].map(([dx, dy]) => [
      canvas.left + ((x + dx) * canvas.width) / width,
      canvas.top + (1 - (y + dy) / height) * canvas.height,
    ])
    return {
      points,
      taps: () => taps,
      hide,
      cleared: () => !layer.getChildByName('Tenon input mask'),
      dispose: () => layer.destroy(),
    }
  })
  try {
    const points = await probe.evaluate((p) => p.points)
    for (const masked of [true, false]) {
      if (!masked) {
        await probe.evaluate((p) => p.hide())
        await page.waitForFunction((p) => p.cleared(), probe)
      }
      for (const [x, y] of points) await page.mouse.click(x, y, { delay: 80 })
      assert.equal(await probe.evaluate((p) => p.taps()), masked ? 0 : points.length)
    }
    console.log('Resized input mask blocked center and corners until hidden')
  } finally {
    await probe.evaluate((p) => p.dispose())
    await probe.dispose()
  }
}

async function preview(directory, inspect) {
  const root = path.resolve(directory ?? path.join(fs.readFileSync('.creator-test', 'utf8'), 'web/build/web'))
  assert(fs.existsSync(path.join(root, 'index.html')), 'Run npm run creator first')
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname === '/favicon.ico' && !fs.existsSync(path.join(root, 'favicon.ico')))
      return res.writeHead(204).end()
    const file = path.resolve(
      root,
      '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
    )
    if (!file.startsWith(root + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
      return res.writeHead(404).end()
    const types = {
      '.js': 'application/javascript',
      '.html': 'text/html',
      '.css': 'text/css',
      '.json': 'application/json',
      '.wasm': 'application/wasm',
      '.wav': 'audio/wav',
    }
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream')
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  let browser, context
  try {
    browser = await openBrowser()
    context = await browser.newContext({ viewport: { width: 1340, height: 1160 } })
    const page = await context.newPage()
    const errors = [],
      ready = []
    page.on('pageerror', (e) => {
      console.error(e.stack)
      errors.push(e.message)
    })
    page.on('console', (msg) => {
      const s = msg.text()
      if (msg.type() === 'error' || /missing script/i.test(s)) {
        console.error(s)
        errors.push(s)
      }
      if (s.includes('TENON_')) {
        console.log(s)
        ready.push(s)
      }
    })
    const wait = (part) =>
      page.waitForEvent('console', { predicate: (m) => m.text().includes(part), timeout: 30000 })
    const done = wait('TENON_READY web 2 Second true')
    await page.goto('http://127.0.0.1:' + server.address().port)
    await done
    assert(ready.includes('TENON_READY web 1 First true'))
    if (inspect) {
      const result = await inspect(page, browser)
      assert.deepEqual(errors, [])
      return result
    }
    const click = async (y, result) => {
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
      await Promise.all([wait(result), page.mouse.click(670, y, { delay: 175 })])
    }
    const muted = 'TENON_STATE {"music":0.6,"effects":0.4,"muted":true}'
    await checkMask(page)
    const services = await page.evaluate(async () => {
      const api = await System.import('chunks:///_virtual/tenon-api.ts')
      const { Prefab } = await System.import('cc')
      const assets = api.createAssets()
      const pool = api.createPrefabPool({
        capacity: 2,
        load: () => assets.acquire('Panel', Prefab),
        reset: () => {},
      })
      const jobs = api.createScheduler(),
        startup = api.createStartup(),
        log = api.createDiagnostics()
      const v = api.createVirtualList({
        rowHeight: 10,
        create: () => ({}),
        bind: () => {},
        recycle: () => {},
        destroy: () => {},
      })
      jobs.schedule({
        run() {
          startup.mark('ready')
          log.record('test', 'ready')
          v.update(100, 0, 30)
        },
      })
      jobs.runFrame(20)
      const binding = v.at(0)
      if (v.count !== 3 || !binding.valid() || log.read().length !== 1 || startup.read().marks.length !== 1)
        throw Error('Runtime services')
      v.update(100, 100, 30)
      if (binding.valid()) throw Error('Stale binding')
      jobs.dispose()
      v.dispose()
      const quality = api.createQuality({ initial: 'high' })
      const times = api.createTimings()
      const end = times.start('warmup')
      try {
        const batch = api.warmup(
          [1, 2].map((n) => ({ key: String(n), run: () => pool.prewarm(n) })),
          { perFrame: 1, concurrency: 1 },
        )
        const results = await batch.done
        end()
        const node = await pool.borrow()
        pool.release(node)
        quality.pressure()
        const stats = api.frameStats(60)
        stats.sample(25)
        const group = api.experimentGroup('test', 'player', [{ name: 'a', weight: 1 }])
        const ads = api.createAds(
          { mode: 'disabled', units: { test: '' } },
          {
            diagnostic: (event) => {
              observed = event.status
            },
          },
        )
        let observed
        await ads.showRewarded('test')
        ads.dispose()
        return [
          results.map((r) => r.status),
          pool.stats().hits,
          quality.tier,
          times.read()[0].count,
          stats.budget().over,
          group,
          observed,
        ]
      } finally {
        quality.dispose()
        pool.dispose()
        assets.dispose()
      }
    })
    assert.deepEqual(services, [['ready', 'ready'], 1, 'low', 1, 1, 'a', 'unavailable'])
    console.log('Quality, frame warmup, prefab pool, timing, experiment and ad diagnostics OK')
    await click(456, muted)
    await click(526, 'BONUS_RESULT unavailable')
    await click(666, 'TENON_READY web 3 First true')
    assert.equal(ready.at(-2), muted)
    await Promise.all([wait('TENON_READY web 2 Second true'), page.reload()])
    assert.equal(ready.at(-2), muted)
    await click(456, 'TENON_STATE {"music":0.6,"effects":0.4,"muted":false}')
    for (const [width, height] of [
      [375, 812],
      [844, 390],
      [768, 1024],
    ]) {
      const [msg] = await Promise.all([
        wait('FIT_RESULT ' + width + ' '),
        page.setViewportSize({ width, height }),
      ])
      const v = JSON.parse(msg.text().slice(msg.text().indexOf('{')))
      assert(
        v.scale > 0 && v.scale * 750 <= v.right - v.left + 1e-6 && v.scale * 1334 <= v.bottom - v.top + 1e-6,
      )
      console.log('Viewport OK', width, height)
    }
    const saved = await page.evaluate(async () => {
      const { createStorage } = await System.import('chunks:///_virtual/tenon-api.ts')
      const open = () =>
        createStorage('test').slot('large', {
          version: 1,
          valid: (value) => typeof value?.data === 'string',
        })
      const slot = open()
      const data = 'a'.repeat(1024 * 1024)
      const original = { data }
      const first = slot.writeAsync(original)
      original.data = 'changed'
      await first
      slot.defer(() => ({ data: data + 'b' }))
      const committed = await slot.flushAsync()
      const current = open().read()
      const key = 'tenon:test:large'
      return (
        committed &&
        !slot.dirty &&
        current.value.data === data + 'b' &&
        !current.interrupted &&
        localStorage.getItem(key + ':backup') === JSON.stringify({ version: 1, value: { data } }) &&
        localStorage.getItem(key + ':candidate') === null
      )
    })
    assert.equal(saved, true)
    console.log('1 MiB async save and backup OK')
    const batch = await page.evaluate(async () => {
      const { createStorage } = await System.import('chunks:///_virtual/tenon-api.ts')
      const open = () =>
        createStorage('test').partitioned('large', {
          version: 1,
          valid: (v) => typeof v === 'string',
        })
      const slot = open()
      for (let i = 0; i < 32; i++) slot.defer('bag/' + i, () => 'a'.repeat(32768))
      await slot.flushAsync()
      slot.set('bag/8', 'potion')
      slot.set('coins', '90')
      await slot.flushAsync()
      const data = await open().readAsync()
      return (
        data.found &&
        !data.interrupted &&
        !data.recovered &&
        data.value.size === 33 &&
        data.value.get('bag/8') === 'potion' &&
        data.value.get('coins') === '90' &&
        data.value.get('bag/7').length === 32768 &&
        localStorage.getItem('tenon:test:large') !== null
      )
    })
    assert.equal(batch, true)
    console.log('Partitioned 1 MiB save, atomic update and sliced read OK')
    const progress = await page.evaluate(async () => {
      const { createGameSave } = await System.import('chunks:///_virtual/tenon-api.ts')
      const open = () => createGameSave({ gameId: 'browser-test', defaults: { level: 1 }, autosaveMs: 20 })
      const first = open()
      await first.load()
      first.update({ level: first.get('level') + 1 })
      first.update({ level: first.get('level') + 1 })
      await new Promise((resolve) => setTimeout(resolve, 80))
      if (first.dirty) throw Error('Autosave timer did not flush')
      first.dispose()
      const second = open()
      const data = await second.load()
      second.dispose()
      return data
    })
    assert.deepEqual(progress, { level: 3 })
    console.log('Simple autosave and reopen OK')
    const retried = await page.evaluate(async () => {
      const { createGameSave, rawStore } = await System.import('chunks:///_virtual/tenon-api.ts')
      const options = { gameId: 'browser-retry', defaults: { level: 1 } }
      let fail = true
      const writer = createGameSave({
        ...options,
        store: {
          ...rawStore,
          get(key) {
            const value = rawStore.get(key)
            if (fail && value && key.endsWith(':candidate')) {
              fail = false
              throw Error('candidate readback')
            }
            return value
          },
        },
      })
      await writer.load()
      writer.update({ level: 7 })
      try {
        writer.flush()
        throw Error('Expected the first verification to fail')
      } catch (error) {
        if (error.message !== 'candidate readback' || !writer.dirty) throw error
      }
      writer.flush()
      writer.dispose()
      const reopened = createGameSave(options)
      const data = await reopened.load()
      reopened.dispose()
      return data
    })
    assert.deepEqual(retried, { level: 7 })
    console.log('First candidate readback retry and reopen OK')
    assert.deepEqual(errors, [])
    console.log('Scene and Prefab OK')
  } finally {
    await context?.close()
    await browser?.close()
    server.close()
  }
}
module.exports = { preview }
async function verifyBuilds(directory) {
  await preview(directory)
  if (directory) return
  const mobile = path.join(fs.readFileSync('.creator-test', 'utf8'), 'mobile/build/web')
  await preview(mobile, async (page) => {
    let grants = 0
    page.on('console', (msg) => {
      if (msg.text() === 'BONUS_GRANTED') grants++
    })
    for (const status of ['completed', 'unavailable']) {
      await Promise.all([
        page.waitForEvent('console', { predicate: (msg) => msg.text() === 'BONUS_RESULT ' + status }),
        page.mouse.click(670, 538, { delay: 175 }),
      ])
    }
    assert.equal(grants, 1)
    console.log('Preview reward without ID granted once OK')
  })
}
if (require.main === module)
  verifyBuilds(process.argv[2]).catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
