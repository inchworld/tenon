'use strict'

const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { openBrowser } = require('../tools/test-browser.cjs')

async function inspect() {
  const browser = await openBrowser()
  try {
    const cdp = await browser.newBrowserCDPSession()
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
    const pid = processInfo.find((p) => p.type === 'browser').id
    const page = await browser.newPage()
    await page.route('https://browser-reuse.test/', (route) =>
      route.fulfill({ body: '<title>test</title>', contentType: 'text/html' }),
    )
    await page.goto('https://browser-reuse.test/')
    const saved = await page.evaluate(() => {
      const previous = localStorage.getItem('save')
      localStorage.setItem('save', 'test')
      return previous
    })
    assert.equal(saved, null, 'Test state leaked between connections')
    return { browser, page, pid }
  } catch (error) {
    await browser.close()
    throw error
  }
}

async function check() {
  if (!process.argv.includes('--child')) {
    const child = () => promisify(execFile)(process.execPath, [__filename, '--child'], { timeout: 60000 })
    const [a, b] = await Promise.all([child(), child()])
    assert.equal(a.stdout.trim(), b.stdout.trim(), 'Concurrent first connections started separate processes')
  }
  const { browser, page, pid } = await inspect()
  try {
    if (process.argv.includes('--child')) {
      console.log(pid)
      return
    }
    const another = async () => {
      const result = await promisify(execFile)(process.execPath, [__filename, '--child'], { timeout: 60000 })
      assert.equal(Number(result.stdout.trim()), pid, 'Separate process launched another browser')
    }
    await Promise.all([another(), another()])
    assert.equal(await page.evaluate(() => localStorage.getItem('save')), 'test')
    console.log('Parallel connections isolated, browser PID', pid)
  } finally {
    await page.close()
    await browser.close()
  }
  const next = await inspect()
  try {
    assert.equal(next.pid, pid, 'Closing the last client killed the shared browser')
    console.log('Reconnected after closing all clients, browser PID', next.pid)
  } finally {
    await next.page.close()
    await next.browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
