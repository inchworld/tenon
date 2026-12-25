const { openBrowser } = require('../tools/test-browser.cjs')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const http = require('node:http')
async function preview() {
  const root = path.resolve(
    process.argv[2] ?? path.join(fs.readFileSync('.creator-test', 'utf8'), 'web/build/web'),
  )
  assert(fs.existsSync(path.join(root, 'index.html')), 'Run npm run creator first')
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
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
    const click = async (y, result) => {
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
      await Promise.all([wait(result), page.mouse.click(670, y, { delay: 175 })])
    }
    const muted = 'TENON_STATE {"music":0.6,"effects":0.4,"muted":true}'
    await click(456, muted)
    await page.mouse.click(670, 526, { delay: 130 })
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
    assert.deepEqual(errors, [])
    console.log('Scene and Prefab OK')
  } finally {
    await context?.close()
    await browser?.close()
    server.close()
  }
}
preview().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
