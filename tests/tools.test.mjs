import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry, npm } from './helpers.mjs'
import { pkg, read, write, json, stat, digest } from '../tools/files.mjs'
import { catalog, contract, find, installed, markdown, renderModule } from '../tools/catalog.mjs'
import { graph } from '../tools/graph.mjs'
import { loadTenon, memoryStore, createClock, deferred, flush } from '../testing/runtime.mjs'
import { createHost, fakeVideo } from '../testing/hosts.mjs'

const root = temp()
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

function cli(cwd, ...args) {
  try {
    return {
      status: 0,
      stdout: execFileSync(process.execPath, args, {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
        windowsHide: true,
      }),
      stderr: '',
    }
  } catch (error) {
    return { status: error.status, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '') }
  }
}
const repo = (...args) => cli(pkg, pkg + '/tools/tenon.mjs', ...args)
function failureOf(result, code) {
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal(result.stdout, '')
  const error = JSON.parse(result.stderr)
  assert.equal(error.ok, false)
  assert.equal(error.code, code, result.stderr)
  assert(error.message && error.fix)
  return error
}

test('catalog | every module declares a contract, platforms and examples', () => {
  const data = catalog()
  assert.equal(data.version, json(pkg + '/package.json').version)
  const dirs = fs.readdirSync(pkg + '/modules').filter((name) => !name.endsWith('.meta'))
  assert.deepEqual(data.modules.map((item) => item.id).sort(), dirs.sort())
  for (const item of data.modules) {
    assert(item.summary && item.verify, item.id + ': summary/verify')
    assert(item.limits.length > 0, item.id + ': limits')
    assert(item.examples.length > 0, item.id + ': examples')
    assert(item.usage.includes("from './tenon-api'"), item.id)
    assert(
      item.exports.every((e) => e.signature && !e.signature.includes('extends extends')),
      item.id,
    )
    assert.equal(item.import, './tenon/' + item.id + '/index')
    assert.deepEqual(item.buildTargets, ['web', 'wechat', 'douyin'])
    assert(item.platforms.every((t) => item.support[t] !== 'unsupported'))
    for (const example of item.examples) assert(stat(pkg + '/' + example)?.isFile(), example)
    const generated = read(pkg + '/modules/' + item.id + '/index.ts')
    assert.equal(contract(generated, item.id).summary, item.summary)
  }
  assert.match(markdown(data), /Tenon .* 模块目录/)
  assert.equal(read(pkg + '/docs/catalog.md'), markdown(data))
  assert.throws(() => contract('/** @summary only */', 'broken'), /contract needs @verify/)
  assert.throws(() => contract('/** @verify only */', 'broken'), /contract needs @summary/)
  const source = read(pkg + '/modules/ads/index.ts')
  for (const tag of ['summary', 'limit', 'example', 'verify']) {
    for (const replacement of ['ordinary text', '@' + tag + '  ']) {
      const invalid = source.replace(new RegExp('@' + tag + '.*'), replacement)
      assert.throws(() => contract(invalid, 'ads'), { code: 'E_CONTRACT', message: new RegExp('@' + tag) })
    }
  }
})

test('catalog | exports carry signatures and explain prints paste-ready lines', () => {
  const item = find('ads')
  assert.equal(item.id, 'ads')
  assert.equal(item.installedInGame, false)
  const create = item.exports.find((entry) => entry.name === 'createAds')
  assert.equal(create.kind, 'function')
  assert.match(create.signature, /createAds\(/)
  assert.match(renderModule(item), /export \{ .*createAds.* \} from '\.\/tenon\/ads\/index'/)
  assert.match(renderModule(item, true), /export type \{ .*AdsConfig.* \} from '\.\/tenon\/ads\/index'/)
  assert.match(renderModule(item), /game: not exported/)
})

test('catalog | unknown module gives a stable code and fix', () => {
  assert.throws(
    () => find('nope'),
    (error) => {
      assert.equal(error.code, 'E_UNKNOWN_MODULE')
      assert.match(error.fix, /tenon list --json/)
      return true
    },
  )
  const result = repo('explain', 'nope')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Code: E_UNKNOWN_MODULE/)
  assert.match(result.stderr, /Fix: Run: tenon list --json/)
  const jsonResult = repo('explain', 'nope', '--json')
  assert.equal(jsonResult.status, 1)
  const error = JSON.parse(jsonResult.stderr)
  assert.equal(error.ok, false)
  assert.equal(error.code, 'E_UNKNOWN_MODULE')
  assert.match(error.fix, /tenon list/)
})

test('catalog | accumulating paste suggestions yields a valid entry on every target', () => {
  const cwd = process.cwd()
  const dir = root + '/all-exports'
  const file = dir + '/assets/tenon-api.ts'
  const data = catalog()
  write(file, '')
  for (const { id } of data.modules) {
    const item = find(id, data, installed(dir))
    fs.appendFileSync(file, item.paste.join('\n') + '\n')
    assert.deepEqual(find(id, data, installed(dir)).paste, [], id)
  }
  const names = new Set(data.modules.flatMap((item) => item.exports.map((e) => e.name)))
  try {
    process.chdir(dir)
    for (const target of ['web', 'wechat', 'douyin']) assert.deepEqual(graph(target).exported, names)
  } finally {
    process.chdir(cwd)
  }
})

test('catalog | list and explain JSON reflect the game entry', () => {
  const dir = temp()
  try {
    write(dir + '/assets/tenon-api.ts', "export { createAds, type AdsConfig } from './tenon/ads/index'\n")
    const current = installed(dir)
    assert.equal(current.exists, true)
    assert.deepEqual(current.modules.get('ads'), ['createAds', 'AdsConfig'])
    const item = find('ads', catalog(), current)
    assert.equal(item.installedInGame, true)
    assert.deepEqual(item.exported, ['createAds', 'AdsConfig'])
    assert.match(renderModule(item), /game: exported = createAds, AdsConfig/)
    assert.match(renderModule(item), /not yet exported: .*RewardedAds/)
    assert.equal(item.paste.length, 1)
    assert.match(item.paste[0], /^export type /)
    assert.doesNotMatch(item.paste[0], /createAds|AdsConfig/)
    write(
      dir + '/assets/tenon-api.ts',
      "export { createAds as makeAds } from './tenon/ads/index'\nexport type { Video } from './tenon/ad-driver/index'\n",
    )
    const aliased = find('ads', catalog(), installed(dir))
    assert.deepEqual(aliased.exported, ['makeAds'])
    assert.deepEqual(aliased.conflicts, ['Video'])
    assert.doesNotMatch(aliased.paste.join('\n'), /createAds|Video/)
    assert.match(renderModule(aliased), /choose an alias: Video/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const listed = repo('list')
  assert.equal(listed.status, 0)
  assert.equal(listed.stdout.trim().split('\n').length, catalog().modules.length)
  const wechat = JSON.parse(repo('list', '--target', 'wechat', '--json').stdout)
  assert.equal(wechat.target, 'wechat')
  assert(wechat.modules.length > 0)
  assert(wechat.modules.every((item) => item.support.wechat && item.support.wechat !== 'unsupported'))
  assert(!wechat.modules.some((item) => item.id === 'sidebar'))
  const explained = JSON.parse(repo('explain', 'storage', '--json').stdout)
  assert.equal(explained.id, 'storage')
  const bad = repo('list', '--target', 'nope', '--json')
  assert.equal(bad.status, 1)
  assert.equal(JSON.parse(bad.stderr).code, 'E_USAGE')
})

test('catalog | concise task search distinguishes real, preview and unsupported drivers', () => {
  const list = repo('list', '--json').stdout
  assert(Buffer.byteLength(list) < 10000)
  const modules = JSON.parse(list).modules
  assert(modules.every((item) => !item.exports && !item.files))
  assert.equal(modules.find((item) => item.id === 'login').support.web, 'unsupported')
  assert.equal(modules.find((item) => item.id === 'ads').support.web, 'preview')
  const search = (q, ...args) =>
    JSON.parse(repo('search', q, ...args, '--json').stdout).modules.map((m) => m.id)
  assert.deepEqual(search('存档', '--target', 'web').sort(), ['save', 'storage'])
  assert.equal(search('复活')[0], 'ads')
  assert.equal(search('看广告复活')[0], 'ads')
  assert.equal(search('切后台保存')[0], 'save')
  assert.equal(search('资源预热')[0], 'warmup')
  assert.equal(search('createGameSave')[0], 'save')
  assert.deepEqual(search('录屏', '--target', 'web'), [])
  const unavailable = JSON.parse(repo('search', '--target', 'web', '录屏', '--json').stdout).unavailable
  assert.equal(unavailable[0].id, 'recording')
  assert.match(unavailable[0].reason, /录屏/)
  assert.deepEqual(search('不存在的名字'), [])
  const full = JSON.parse(repo('explain', 'save', '--full', '--json').stdout)
  assert.match(full.declaration, /defaults: T;/)
  assert.match(full.declaration, /flush: \(\) => boolean/)
  assert.equal(full.requiresCreatorTypes, true)
  assert(full.dependencies.includes('lifecycle'))
  assert.deepEqual(full.examplePaste, ["export { createGameSave } from './tenon/save/index'"])
  assert.match(full.usage, /await save.load\(\)/)
  assert.match(repo('explain', 'ui', '--full').stdout, /class TenonView extends Component/)
})

test('testing | default source never falls back to the package or caches failed loads', () => {
  const dir = root + '/not-synced'
  assert.throws(() => loadTenon({ root: dir }), { code: 'E_MANIFEST' })
  const file = dir + '/assets/tenon/storage/index.ts'
  const driver = dir + '/assets/tenon/storage/driver.ts'
  const api = dir + '/assets/tenon-api.ts'
  write(api, "export { local } from './tenon/storage/index'")
  write(file, "export { local } from './driver'")
  write(driver, "export const local = 'game'")
  write(
    dir + '/.tenon/manifest.json',
    JSON.stringify({
      target: 'web',
      entry: digest(api),
      files: { 'storage/index.ts': digest(file), 'storage/driver.ts': digest(driver) },
    }),
  )
  fs.unlinkSync(file)
  fs.unlinkSync(driver)
  const use = loadTenon({ root: dir })
  assert.throws(() => loadTenon({ root: dir, env: createHost('wechat').env }), { code: 'E_HOST_TARGET' })
  assert.equal(use.source, 'game')
  for (let i = 0; i < 2; i++)
    assert.throws(() => use('storage'), /Missing Tenon source .*tenon.*storage.*tenon sync web/)
  write(dir + '/assets/tenon/storage/index.ts', "export { local } from './driver'")
  assert.throws(() => use('storage'), /Missing Tenon source .*driver/)
  write(dir + '/assets/tenon/storage/driver.ts', "export const local = 'game'")
  assert.equal(use('storage').local, 'game')
  write(driver, "export const local = 'changed'")
  assert.throws(() => loadTenon({ root: dir })('storage'), { code: 'E_OUTPUT_CHANGED' })
  write(dir + '/.tenon/pending.json', '{}')
  assert.throws(() => loadTenon({ root: dir }), { code: 'E_INTERRUPTED' })
  assert.throws(() => loadTenon({ source: 'wrong' }), /Expected source/)
})

test('testing | clock, store, deferred, fake video and host basics', async () => {
  const store = memoryStore({ a: '1' })
  assert.equal(store.get('a'), '1')
  assert.equal(store.get('missing'), null)
  store.set('b', '2')
  store.remove('a')
  assert.equal(store.get('a'), null)

  const clock = createClock()
  const order = []
  const cancel = clock.after(100, () => order.push('slow'))
  clock.after(10, () => order.push('fast'))
  assert.equal(clock.size, 2)
  cancel()
  clock.advance(50)
  assert.deepEqual(order, ['fast'])
  clock.after(5, () => order.push('tick'))
  clock.run()
  assert.deepEqual(order, ['fast', 'tick'])
  assert.equal(clock.size, 0)
  const fake = createClock()
  const ticks = []
  fake.after(100, () => ticks.push('first'))
  fake.after(75, () => {
    ticks.push(fake.now())
    fake.after(25, () => ticks.push('nested'))
  })
  fake.after(100, () => ticks.push('second'))
  fake.advance(50)
  assert.deepEqual(ticks, [])
  fake.advance(50)
  assert.deepEqual(ticks, [75, 'first', 'second', 'nested'])
  assert.equal(fake.now(), 100)
  assert.throws(() => fake.advance(-1), RangeError)

  const request = deferred()
  let settled = false
  request.promise.then(() => (settled = true))
  await flush()
  assert.equal(settled, false)
  request.resolve(3)
  assert.equal(await request.promise, 3)

  const video = fakeVideo()
  const closed = []
  video.onClose((value) => closed.push(value.isEnded))
  await video.load()
  await video.show()
  video.complete(true)
  video.cancel()
  assert.deepEqual(closed, [true, false])
  assert.equal(video.shown, 1)
  assert.equal(video.loaded, 1)
  await video.destroy()
  assert.equal(video.destroyed, true)

  for (const target of ['web', 'wechat', 'douyin']) {
    const { env, control } = createHost(target)
    assert.equal(control.storage.get('x'), null)
    control.storage.set('x', 'y')
    assert.equal(
      env.localStorage?.getItem('x') ?? env.wx?.getStorageSync('x') ?? env.tt?.getStorageSync('x'),
      'y',
    )
    if (target === 'web') {
      const use = loadTenon({ target, env, source: 'package' })
      let resized = 0
      const off = use('device').onWindowResize(() => resized++)
      control.resize()
      off()
      control.resize()
      assert.equal(resized, 1)
      assert.deepEqual(use('launch').launchOptions().query, {})
    }
  }
  const queryHost = createHost('web', { query: { from: 'share', id: '7' } })
  assert.deepEqual(
    loadTenon({ target: 'web', env: queryHost.env, source: 'package' })('launch').launchOptions().query,
    {
      from: 'share',
      id: '7',
    },
  )
  assert.throws(() => createHost('nope'), /Expected web, wechat or douyin/)
  assert.throws(() => loadTenon({ source: 'package', target: 'nope' }), /Expected web, wechat or douyin/)
})

test('testing | package mode loads each target driver and preview switches', async () => {
  for (const target of ['web', 'wechat', 'douyin']) {
    const { env, control } = createHost(target)
    const use = loadTenon({ target, env, source: 'package' })
    assert.equal(use.source, 'package')
    assert.equal(use('platform').platform.target, target)
    const storage = use('storage').createStorage('game')
    const slot = storage.slot('save', { version: 1, valid: (value) => typeof value === 'number' })
    slot.write(7)
    assert.deepEqual(slot.read(), { found: true, value: 7, recovered: false, interrupted: false })

    const seen = []
    const release = use('lifecycle').onForeground((shown) => seen.push(shown))
    control.hide()
    control.show()
    release()
    assert.equal(seen.join(','), 'true,false,true', target + ' lifecycle ' + seen)

    const share = use('share')
    const shared = await share.share({ title: 't', query: 'x=1' })
    assert.equal(shared, target === 'web' ? 'unsupported' : target === 'wechat' ? 'requested' : 'confirmed')
    if (target !== 'web') assert.equal((await use('login').login()).code, 'test-code')
    if (target === 'web') await assert.rejects(() => use('login').login(), /unsupported/)

    const ads = use('ads').createAds({ mode: 'real', units: { bonus: 'unit' } })
    assert.equal(ads.isSupported('bonus'), target !== 'web')
    if (target !== 'web') {
      const result = ads.showRewarded('bonus')
      await flush()
      control.completeVideo(true)
      assert.equal((await result).status, 'completed')
      const second = ads.showRewarded('bonus')
      await flush()
      control.completeVideo(false)
      assert.equal((await second).status, 'cancelled')
      assert(control.videos.length >= 1)
    } else {
      assert.equal((await ads.showRewarded('bonus')).status, 'unavailable')
    }
  }
  const previewEnv = createHost('web').env
  const release = loadTenon({ target: 'web', env: previewEnv, source: 'package' })
  assert.equal(release('environment').isPreview(), false)
  assert.equal(
    (
      await release('ads')
        .createAds({ mode: 'mock', units: { bonus: '' } })
        .showRewarded('bonus')
    ).status,
    'unavailable',
  )
  const preview = loadTenon({ target: 'web', env: previewEnv, source: 'package', preview: true })
  assert.equal(preview('environment').isPreview(), true)
  assert.equal(preview('environment').previewBuild, true)
  assert.equal(
    (
      await preview('ads')
        .createAds({ mode: 'mock', units: { bonus: '' } })
        .showRewarded('bonus')
    ).status,
    'completed',
  )
})

const { first, url } = snapshots(root)
let template
function fixture() {
  if (!template) {
    template = root + '/template'
    game(template, url + first, entry(['ads', 'storage', 'platform', 'share', 'login']))
    write(
      template + '/tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            target: 'ES2020',
            module: 'commonjs',
            skipLibCheck: true,
            noEmit: true,
          },
          include: ['assets'],
        },
        null,
        2,
      ),
    )
    npm(template, 'run', 'tenon', '--', 'sync', 'web')
  }
  return template
}
const bin = (cwd, ...args) => cli(cwd, cwd + '/node_modules/@inchworld/tenon/tools/tenon.mjs', ...args)

test('CLI | JSON failures keep actionable diagnostics on stderr only', () => {
  const dir = root + '/failures'
  fs.cpSync(fixture(), dir, { recursive: true })
  failureOf(bin(dir, 'sync', 'unknown', '--json'), 'E_TARGET')
  failureOf(bin(dir, 'check', '--json'), 'E_USAGE')
  failureOf(bin(dir, 'pack', 'web', '--json'), 'E_PACK')
  const api = dir + '/assets/tenon-api.ts'
  const original = read(api)
  write(api, "export { absent } from './tenon/ads/index'")
  for (const verb of ['doctor', 'sync', 'check']) {
    const error = failureOf(bin(dir, verb, 'web', '--json'), 'E_GRAPH_TYPE')
    assert.match(error.message, /absent/)
  }
  write(api, original)
  write(dir + '/.tenon/manifest.json', '{')
  for (const verb of ['doctor', 'check']) failureOf(bin(dir, verb, 'web', '--json'), 'E_MANIFEST')
  write(dir + '/package-lock.json', '{')
  const report = failureOf(bin(dir, 'doctor', 'web', '--json'), 'E_LOCK')
  assert.deepEqual(
    report.checks.filter((c) => c.status === 'fail').map((c) => c.code),
    ['E_LOCK', 'E_MANIFEST'],
  )
  const pkgDir = dir + '/node_modules/@inchworld/tenon'
  const module = pkgDir + '/modules/ads/index.ts'
  const source = read(module)
  for (const tag of ['limit', 'example']) {
    write(module, source.replace(new RegExp('@' + tag + '.*'), ''))
    const result = cli(dir, pkgDir + '/tools/catalog.mjs', '--check')
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp('ads: contract needs @' + tag))
    assert.match(result.stderr, /Code: E_CONTRACT/)
  }
})

test('doctor | a synced game is healthy, stale state explains itself', () => {
  const a = root + '/doctor'
  fs.cpSync(fixture(), a, { recursive: true })
  try {
    const ok = bin(a, 'doctor', 'web', '--json')
    assert.equal(ok.status, 0, ok.stdout + ok.stderr)
    const report = JSON.parse(ok.stdout)
    assert.equal(report.ok, true)
    assert(
      report.checks.every(
        (check) => check.status === 'ok' || (check.status === 'warn' && check.name.startsWith('support:')),
      ),
      JSON.stringify(report.checks, null, 2),
    )
    assert(bin(a, 'doctor', 'web').stdout.includes('OK'))
    const bad = bin(a, 'doctor', 'switch', '--json')
    assert.equal(bad.status, 1)
    assert.equal(JSON.parse(bad.stderr).code, 'E_TARGET')

    write(a + '/assets/tenon-api.ts', entry(['ads', 'storage', 'platform', 'environment']))
    const stale = bin(a, 'doctor', 'web', '--json')
    const staleReport = failureOf(stale, 'E_MANIFEST')
    const sync = staleReport.checks.find((check) => check.name === 'sync')
    assert.equal(sync.status, 'fail')
    assert.match(sync.fix, /tenon sync web/)

    bin(a, 'sync', 'web')
    bin(a, 'sync', 'web', '--preview')
    const mismatch = bin(a, 'doctor', 'web', '--json')
    assert.match(failureOf(mismatch, 'E_MANIFEST').message, /preview mode changed/)
    const preview = bin(a, 'doctor', 'web', '--preview', '--json')
    assert.equal(preview.status, 0, preview.stdout + preview.stderr)

    fs.rmSync(a + '/assets/tenon-api.ts')
    const missing = bin(a, 'doctor', 'web', '--json')
    const entryCheck = failureOf(missing, 'E_MISSING_ENTRY').checks.find((check) => check.name === 'entry')
    assert.equal(entryCheck.status, 'fail')
  } finally {
    fs.rmSync(a, { recursive: true, force: true, maxRetries: 3 })
  }
  const outside = repo('doctor', 'web', '--json')
  const outsideReport = failureOf(outside, 'E_MISSING_ENTRY')
  assert.equal(outsideReport.ok, false)
  assert(outsideReport.checks.some((check) => check.name === 'entry' && check.status === 'fail'))
  assert(outsideReport.checks.some((check) => check.name === 'assets' && check.status === 'fail'))
})

test('typecheck | uses the game tsconfig and reports stable codes', () => {
  const a = root + '/typecheck'
  fs.cpSync(fixture(), a, { recursive: true })
  try {
    write(
      a + '/assets/Game.ts',
      "import { createAds } from './tenon-api'\nexport const ads = createAds({ mode: 'disabled', units: {} })\n",
    )
    const ok = bin(a, 'typecheck', '--json')
    assert.equal(ok.status, 0, ok.stdout + ok.stderr)
    const report = JSON.parse(ok.stdout)
    assert.equal(report.ok, true)
    assert.match(bin(a, 'typecheck').stdout, /Typecheck OK/)

    write(
      a + '/assets/Game.ts',
      "import { createAds } from './tenon-api'\nexport const ads: number = createAds({ mode: 'disabled', units: {} })\n",
    )
    const failed = bin(a, 'typecheck', '--json')
    const failure = failureOf(failed, 'E_TYPECHECK')
    assert.equal(failure.diagnostics[0].code, 'TS2322')
    assert.equal(failure.diagnostics[0].file, 'assets/Game.ts')
    assert.match(failure.output, /Type 'RewardedAds' is not assignable to type 'number'/)
    assert.match(failure.fix, /tenon typecheck/)

    fs.rmSync(a + '/tsconfig.json')
    const noConfig = bin(a, 'typecheck', '--json')
    failureOf(noConfig, 'E_MISSING_TSCONFIG')
    fs.rmSync(a + '/assets/tenon-api.ts')
    const noEntry = bin(a, 'typecheck', '--json')
    failureOf(noEntry, 'E_MISSING_ENTRY')
  } finally {
    fs.rmSync(a, { recursive: true, force: true, maxRetries: 3 })
  }
  const types = JSON.parse(bin(fixture(), 'typecheck', '--json').stdout)
  assert.equal(types.ok, true)
  assert.match(types.typescript, /^5\./)
  // A tsconfig that needs Creator types fails with an actionable code when they are not installed.
  const b = root + '/creator-types'
  fs.cpSync(fixture(), b, { recursive: true })
  try {
    assert(!fs.existsSync(b + '/node_modules/@cocos/creator-types'))
    write(
      b + '/tsconfig.json',
      JSON.stringify({
        compilerOptions: { types: ['@cocos/creator-types/engine'], skipLibCheck: true, noEmit: true },
        include: ['assets'],
      }),
    )
    const missing = failureOf(bin(b, 'typecheck', '--json'), 'E_MISSING_CREATOR_TYPES')
    assert.match(missing.fix, /@cocos\/creator-types@3\.8\.8/)
  } finally {
    fs.rmSync(b, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('doctor and typecheck | inherited settings, missing cc and uncovered game code', () => {
  const dir = root + '/coverage'
  fs.cpSync(fixture(), dir, { recursive: true })
  const config = dir + '/tsconfig.json'
  const base = read(config)
  function both(code) {
    for (const args of [['doctor', 'web'], ['typecheck']]) {
      const result = bin(dir, ...args, '--json')
      if (code) failureOf(result, code)
      else assert.equal(result.status, 0, result.stderr)
    }
  }
  write(config, '{"extends":"./temp/tsconfig.cocos.json"}')
  both('E_MISSING_CREATOR_CONFIG')
  write(config, '{"extends":"./base.json"}')
  both('E_TSCONFIG')
  write(dir + '/base.json', base)
  write(dir + '/assets/Skipped.ts', 'export const coins:number="bad"')
  write(config, '{"extends":"./base.json","exclude":["assets/Skipped.ts"]}')
  both('E_TYPE_COVERAGE')
  write(config, '{"extends":"./base.json","compilerOptions":{"noCheck":true}}')
  both('E_TYPE_COVERAGE')
  write(config, '{"extends":"./base.json","exclude":["assets/Skipped.ts"]}')
  write(dir + '/assets/Game.ts', "import './Skipped'")
  failureOf(bin(dir, 'typecheck', '--json'), 'E_TYPECHECK')
  write(dir + '/assets/Skipped.ts', 'export const coins:number=1')
  both()
  write(dir + '/assets/cc.d.ts', 'declare const engine: UnknownEngineType')
  write(config, '{"extends":"./base.json","compilerOptions":{"lib":["ES2015","DOM"],"skipLibCheck":false}}')
  write(dir + '/assets/tenon/Library.ts', 'export const ready = Promise.resolve(1).finally(() => {})')
  const outdated = failureOf(bin(dir, 'typecheck', '--json'), 'E_TYPECHECK')
  assert.match(outdated.fix, /ES2020/)
  assert.match(outdated.fix, /skipLibCheck/)
  write(
    config,
    '{"extends":"./base.json","compilerOptions":{"lib":["ES2020","DOM","DOM.Iterable"],"skipLibCheck":true}}',
  )
  assert.equal(bin(dir, 'typecheck').status, 0)
  fs.rmSync(dir + '/assets/tenon/Library.ts')
  fs.rmSync(dir + '/assets/cc.d.ts')
  write(config, '{"extends":"./base.json"}')
  write(dir + '/assets/tenon-api.ts', entry(['save']))
  assert.equal(bin(dir, 'sync', 'web').status, 0)
  both('E_MISSING_CREATOR_TYPES')
})

test('entry | aliases, type-only factories and valid type queries', () => {
  const dir = root + '/alias'
  fs.cpSync(fixture(), dir, { recursive: true })
  const api = dir + '/assets/tenon-api.ts',
    file = dir + '/assets/Game.ts'
  write(api, "export type {createAds as make} from './tenon/ads/index'")
  write(file, "import {make} from './tenon-api'; export type Factory = typeof make")
  assert.equal(bin(dir, 'sync', 'web').status, 0)
  const explain = () => JSON.parse(bin(dir, 'explain', 'ads', '--json').stdout)
  const type = explain()
  assert.deepEqual(type.missing.includes('createAds'), true)
  assert.match(type.corrections[0].fix, /export \{ createAds as make \}/)
  assert.match(type.usage, /make as createAds/)
  write(file, "import {make as init} from './tenon-api'; init({})")
  for (const verb of ['sync', 'check', 'doctor']) failureOf(bin(dir, verb, 'web', '--json'), 'E_TYPE_ONLY')
  write(api, "export {createAds as make} from './tenon/ads/index'")
  write(file, "import {createAds} from './tenon-api'")
  const missing = failureOf(bin(dir, 'sync', 'web', '--json'), 'E_MISSING_EXPORT')
  assert.match(missing.fix, /make as createAds/)
  write(file, explain().usage)
  assert.equal(bin(dir, 'sync', 'web').status, 0)
  assert.equal(bin(dir, 'typecheck').status, 0)
})

test('testing subpath | exported modules resolve in an installed game', () => {
  const a = root + '/subpath'
  fs.cpSync(fixture(), a, { recursive: true })
  try {
    const resolved = fs.realpathSync(a + '/node_modules/@inchworld/tenon/testing/index.mjs')
    assert(resolved.endsWith('testing' + path.sep + 'index.mjs') || resolved.endsWith('testing/index.mjs'))
    const probe = a + '/probe.mjs'
    write(
      probe,
      `import * as testing from '@inchworld/tenon/testing'
import * as pack from '@inchworld/tenon/tools/pack.mjs'
console.log(JSON.stringify({ keys: Object.keys(testing).sort(), pack: typeof pack.archive }))
`,
    )
    const out = JSON.parse(execFileSync(process.execPath, [probe], { cwd: a, encoding: 'utf8' }))
    assert.deepEqual(out.keys, [
      'createClock',
      'createHost',
      'deferred',
      'fakeVideo',
      'flush',
      'loadTenon',
      'memoryStore',
    ])
    assert.equal(out.pack, 'function')
    assert(fs.existsSync(a + '/node_modules/@inchworld/tenon/adapters/wechat/rank/bind.js'))
    assert(fs.existsSync(a + '/node_modules/@inchworld/tenon/docs/catalog.md'))
  } finally {
    fs.rmSync(a, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('import boundary | testing helpers stay in Node tests, runtime goes through tenon-api', () => {
  const a = root + '/boundary'
  fs.cpSync(fixture(), a, { recursive: true })
  try {
    const file = a + '/assets/bad.ts'
    const cases = [
      ["import { createHost } from '@inchworld/tenon/testing'", 'E_IMPORT_BOUNDARY'],
      ["import '@inchworld/tenon'", 'E_IMPORT_BOUNDARY'],
      ["import './tenon/ads/index'", 'E_IMPORT_BOUNDARY'],
      ["import { absent } from './tenon-api'", 'E_MISSING_EXPORT'],
    ]
    for (const [line, code] of cases) {
      write(file, line + '\n')
      for (const verb of ['doctor', 'check']) {
        const error = failureOf(bin(a, verb, 'web', '--json'), code)
        assert.match(error.fix, /tenon-api|tests/)
        if (verb === 'doctor') {
          assert.equal(error.checks.find((check) => check.name === 'imports').code, code)
          assert.equal(error.checks.find((check) => check.name === 'sync').status, 'ok')
        }
      }
    }
    write(
      file,
      "import { createAds } from './tenon-api'\nexport const ads = createAds({ mode: 'disabled', units: {} })\n",
    )
    const ok = bin(a, 'check', 'web')
    assert.equal(ok.status, 0, ok.stderr)
  } finally {
    fs.rmSync(a, { recursive: true, force: true, maxRetries: 3 })
  }
})
