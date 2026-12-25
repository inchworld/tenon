'use strict'

// A separate Node process owns Chrome. Each test gets a Playwright connection
// with isolated contexts. Closing that connection leaves other tests running.
const { spawn } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { chromium } = require('playwright-core')

const channel = process.env.BROWSER || 'chrome'
const idleMs = 15 * 60 * 1000
const version = require('playwright-core/package.json').version

// Sibling projects use compatible workers. Browser connections never use the
// user's interactive Chrome profile. Keep incompatible launch flags separate.
const profiles = {
  standard: ['--enable-unsafe-swiftshader'],
  autoplay: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
}

async function address(profile, headless) {
  if (!Object.hasOwn(profiles, profile)) throw Error('Unknown test browser profile')
  const scope = path.resolve(__dirname, '../..')
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        'pw-pool-v1',
        scope,
        os.userInfo().username,
        channel,
        version,
        headless,
        profiles[profile],
      ]),
    )
    .digest('hex')
    .slice(0, 24)
  const dir = path.join(os.tmpdir(), 'game-test-pw-' + key)

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    const stat = fs.lstatSync(dir)
    if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
      throw Error('Insecure Playwright runtime directory: ' + dir)
    if (process.platform !== 'linux') return path.join(dir, 'browser.sock')
  }
  // Use a random Windows pipe or Linux abstract socket. Neither leaves a stale
  // listener behind when the owner exits unexpectedly.
  const file = path.join(dir, 'pipe')
  try {
    fs.writeFileSync(file, randomBytes(24).toString('hex'), { flag: 'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  }
  for (let i = 0; i < 20; i++) {
    const id = fs.readFileSync(file, 'utf8')
    if (/^[a-f0-9]{48}$/.test(id))
      return process.platform === 'linux' ? '\x00game-test-pw-' + id : '\\\\.\\pipe\\game-test-pw-' + id
    await sleep(25)
  }
  throw Error('Invalid browser pipe file: ' + file)
}

async function host(profile, headless) {
  const pipe = await address(profile, headless)
  let running
  let timer
  let clients = 0
  let stopping = false
  async function shutdown() {
    if (stopping) return
    stopping = true
    clearTimeout(timer)
    server.close()
    const browser = await running?.catch(() => null)
    if (browser) await browser.close()
  }
  function scheduleClose() {
    if (!clients && !stopping) {
      clearTimeout(timer)
      timer = setTimeout(shutdown, idleMs)
    }
  }
  async function launch() {
    const browser = await chromium.launchServer({
      channel,
      host: '127.0.0.1',
      headless,
      args: profiles[profile],
    })
    browser.once('close', () => {
      running = undefined
      if (!stopping) shutdown()
    })
    return browser
  }
  const server = net.createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.setTimeout(5000, () => socket.destroy())
    socket.once('data', async (request) => {
      socket.setTimeout(0)
      if (request.toString() !== 'U' || stopping) return socket.destroy()
      clearTimeout(timer)
      clients++
      socket.once('close', () => {
        clients--
        scheduleClose()
      })
      try {
        // Even simultaneous first clients must await the same launch.
        running ??= launch()
        const browser = await running
        socket.write(JSON.stringify({ endpoint: browser.wsEndpoint() }) + '\n')
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message }) + '\n')
        await shutdown()
      }
    })
  })
  // Only the process that wins the listen race can launch a browser.
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e
  })
  server.listen(pipe, scheduleClose)
}

function request(pipe) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe, () => socket.write('U'))
    socket.setTimeout(45000, () => socket.destroy(Error('Browser host timed out')))
    socket.on('error', reject)
    socket.once('close', () => reject(Error('Browser host closed the connection')))
    let data = ''
    function read(chunk) {
      data += chunk
      if (!data.includes('\n')) return
      socket.off('data', read)
      socket.setTimeout(0)
      resolve({ socket, reply: data.trim() })
    }
    socket.setEncoding('utf8').on('data', read)
  })
}

function missing(error) {
  return error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
}

async function acquire(profile, headless) {
  const pipe = await address(profile, headless)
  let child
  for (let i = 0; i < 100; i++) {
    try {
      return await request(pipe)
    } catch (error) {
      if (!missing(error)) throw error
      if (!child) {
        child = spawn(process.execPath, [__filename, '--host', profile, headless ? 'headless' : 'visible'], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        })
        await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
        child.unref()
      }
      await sleep(100)
    }
  }
  throw Error('Shared test browser host unavailable. Check the Node runtime and temporary directory.')
}

async function openBrowser({
  autoplay = false,
  profile = autoplay ? 'autoplay' : 'standard',
  headless = true,
} = {}) {
  const { socket, reply } = await acquire(profile, headless)
  try {
    const { endpoint, error } = JSON.parse(reply)
    if (error) throw Error(error)
    const browser = await chromium.connect(endpoint, { timeout: 15000 })
    browser.once('disconnected', () => socket.destroy())
    if (!browser.isConnected()) socket.destroy()
    return browser
  } catch (error) {
    socket.destroy()
    throw error
  }
}

module.exports = { openBrowser }
if (require.main === module && process.argv[2] === '--host') {
  host(process.argv[3], process.argv[4] !== 'visible').catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
