import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry, npm } from './helpers.mjs'
import { write, read, json, digest, inventory, pkg } from '../tools/files.mjs'
import { shortId } from '../tools/sync.mjs'
const bin = (cwd, ...args) => npm(cwd, 'run', 'tenon', '--', ...args)
const sync = (cwd, target = 'web') => bin(cwd, 'sync', target)
const check = (cwd, target = 'web') => bin(cwd, 'check', target)
function fails(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.match(String(error.stderr), pattern)
    return error.status !== 0
  })
}
const root = temp()
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
const { first, second, url } = snapshots(root)
const a = root + '/a',
  b = root + '/b'
const source = a + '/node_modules/@inchworld/tenon'
const api = a + '/assets/tenon-api.ts'
const out = a + '/assets/tenon'
const manifest = a + '/.tenon/manifest.json'
const current = () => json(manifest)
const packageFiles = ['/package.json', '/package-lock.json']
const snapshot = (dir) => [
  ...packageFiles.map((f) => digest(dir + f)),
  inventory(dir + '/assets'),
  inventory(dir + '/.tenon'),
]
function compile(dir) {
  execFileSync(
    process.execPath,
    [dir + '/node_modules/typescript/bin/tsc', '--project', dir + '/tsconfig.json'],
    { cwd: dir, encoding: 'utf8' },
  )
}
test('UUID | existing paths retain their published Creator identities', () => {
  const { base, ids } = json(pkg + '/tests/uuids.json')
  for (const [file, id] of Object.entries(ids))
    assert.equal(json(pkg + '/' + file).uuid, id, file + ': restore UUID from ' + base)
})
test('A/B/E | independent npm Git installs, target switches, update, npm ci rollback', () => {
  game(a, url + 'v1.0.0', entry())
  game(b, url + second, entry(['core']))
  npm(a, 'install', '-D', '@cocos/creator-types@3.8.8')
  for (const file of [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'LICENSE',
    'examples/start.ts',
    'tests/README.md',
  ])
    assert(fs.existsSync(source + '/' + file))
  assert.match(read(a + '/AGENTS.md'), /tenon-api/)
  assert.match(read(a + '/AGENTS.md'), /typecheck/)
  for (const doc of ['README.md', 'CHANGELOG.md', 'tests/README.md', 'examples/release.md']) {
    const file = path.join(source, doc)
    for (const [, link] of read(file).matchAll(/\]\((?!https?:|#)([^)#]+)/g))
      assert(fs.existsSync(path.join(path.dirname(file), link)), doc + ': missing installed link ' + link)
  }
  write(a + '/assets/Probe.ts', read(pkg + '/tests/creator/Probe.ts'))
  write(a + '/assets/units.ts', 'export const units: Record<string,string> = {}')
  const examples = ['start', 'reward', 'settings', 'release', 'migrate', 'leaderboard', 'autosave']
  for (const file of examples)
    write(
      a + '/assets/' + file + '.ts',
      read(source + '/examples/' + file + '.ts').replaceAll(/\.\.\/modules\/\w+\/index/g, './tenon-api'),
    )
  write(
    a + '/tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        types: ['@cocos/creator-types/engine'],
        strict: true,
        skipLibCheck: true,
        target: 'ES2020',
        module: 'commonjs',
        outDir: 'dist',
      },
      include: ['assets'],
    }),
  )
  sync(b)
  const baseline = snapshot(b)
  const behavior = () => {
    check(b)
    assert.deepEqual(snapshot(b), baseline)
    assert.equal(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import {revision,createScope} from './assets/tenon/core/index.ts';console.log(revision,createScope().disposed)",
        ],
        { cwd: b, encoding: 'utf8', stdio: 'pipe' },
      ).trim(),
      '2 false',
    )
  }
  behavior()
  let original
  for (const target of ['web', 'wechat', 'douyin', 'web']) {
    sync(a, target)
    check(a, target)
    compile(a)
    const plan = current()
    assert(!Object.keys(plan.files).some((key) => key.endsWith('.cjs')))
    assert.equal(plan.commit, first)
    assert.equal(plan.target, target)
    execFileSync(
      process.execPath,
      [
        '-e',
        `
      const assert = require('node:assert/strict')
      global.location = { hostname:'localhost' }
      global.wx = { getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}) }
      global.tt = { getEnvInfoSync:()=>({microapp:{envType:'development'}}) }
      const { createAds } = require('./dist/tenon/ads/index.js')
      const ads = createAds({ mode:'mock', units:{bonus:'real-id'} })
      assert.equal(ads.isSupported('bonus'), false)
      ads.showRewarded('bonus').then(r=>assert.equal(r.status,'unavailable'))
    `,
      ],
      { cwd: a },
    )
    for (const key of Object.keys(plan.files).filter((k) => k.endsWith('/driver.ts')))
      assert.equal(plan.files[key], digest(source + '/adapters/' + target + '/' + key))
    // Adapters can discover shared dependencies in a different order.
    // Compare the metadata of each path, including its UUID.
    const ids = Object.fromEntries(Object.entries(plan.files).filter(([key]) => key.endsWith('.meta')))
    if (!original) original = { ids, files: plan.files }
    assert.deepEqual(ids, original.ids)
    behavior()
  }
  const release = snapshot(a)
  assert(!read(out + '/preview/index.ts').includes('isEnded'))
  for (const target of ['web', 'wechat', 'douyin']) {
    bin(a, 'sync', target, '--preview')
    bin(a, 'check', target, '--preview')
    fails(() => check(a, target), /mode.ts|preview|manifest/)
    assert.equal(current().preview, true)
    assert.equal(current().files['preview/index.ts.meta'], original.files['preview/index.ts.meta'])
    compile(a)
    const exe = `const assert=require('node:assert/strict')
    const {previewAd}=require('./dist/tenon/preview/index.js')
    const {createAds}=require('./dist/tenon/ads/index.js')
    assert.equal(previewAd('completed'),undefined)
    let live=true
    global.location={hostname:'example.com'}
    global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:live?'release':'trial'}})}
    global.tt={getEnvInfoSync:()=>({microapp:{envType:live?'production':'preview'}})}
    assert.equal(previewAd('completed'),undefined)
    live=false
    global.location.hostname='localhost'
    async function run(){
      const bonus=createAds({mode:'mock',units:{bonus:''}})
      assert(bonus.isSupported('bonus'))
      assert.equal((await bonus.showRewarded('bonus')).status,'completed')
      assert.equal((await bonus.showRewarded('typo')).status,'unavailable')
      bonus.dispose()
      const {createCloudSave}=require('./dist/tenon/cloud/index.js')
      const db=createCloudSave({env:'live',collection:'saves'},Number.isInteger)
      await assert.rejects(db.read('level'),/disabled in preview/)
      for(const status of ['completed','cancelled','unavailable','noFill']){
        const driver=previewAd(status)
        assert(driver)
        const ads=createAds({hint:'test'},{driver})
        assert.equal(ads.isSupported('hint'),status!=='unavailable')
        let shown=0
        const result=await ads.showRewarded('hint',()=>shown++)
        assert.equal(result.status,status==='noFill'?'unavailable':status)
        assert.equal(shown,status==='completed'||status==='cancelled'?1:0)
        ads.dispose()
      }
    }
    run().catch(e=>{console.error(e);process.exitCode=1})`
    execFileSync(process.execPath, ['-e', exe], { cwd: a })
  }
  sync(a)
  assert.deepEqual(snapshot(a), release)
  const before = snapshot(a)
  const saved = packageFiles.map((f) => read(a + f))
  npm(a, 'install', '@inchworld/tenon@' + url + second)
  sync(a, 'wechat')
  check(a, 'wechat')
  assert.equal(current().commit, second)
  assert.notEqual(current().files['core/index.ts'], original.files['core/index.ts'])
  behavior()
  packageFiles.forEach((f, i) => write(a + f, saved[i]))
  npm(a, 'ci')
  sync(a)
  check(a)
  compile(a)
  assert.deepEqual(snapshot(a), before)
  behavior()
  fails(() => bin(a, 'check', 'web', '--out', 'build/web'), /unverified/)
  fails(() => bin(a, 'pack', 'web'), /unverified/)
  // Later tests reduce the entry to a subset. Remove the all-modules consumers first.
  for (const file of ['Probe', 'units', ...examples]) fs.unlinkSync(a + '/assets/' + file + '.ts')
})
test('game | check public imports before writing, allow channel data and reject host access', () => {
  const script = a + '/assets/pages/Menu.ts'
  write(api, "export { createAds as ads, type RewardedAds } from './tenon/ads/index'\n")
  write(
    script,
    `import { ads as create, type RewardedAds as Ads } from '../tenon-api'
export { ads as make } from '../tenon-api'
export const channel = 'wx', labels = { wx: '微信', tt: '抖音' }
export type Channel = 'wx' | 'tt'
export const selected = channel === 'wx' ? 'tt' : 'wx'
`,
  )
  sync(a)
  check(a)
  const before = inventory(out)
  write(api, entry(['core']))
  fails(() => sync(a), /Menu.ts:1:10.*"ads".*tenon-api.ts/)
  assert.deepEqual(inventory(out), before)
  write(api, entry(['ads']))
  write(script, "import { createAds } from '../tenon-api'")
  sync(a)
  for (const line of [
    "import { createAudio as audio } from '../tenon-api'",
    "export type { Volumes as Settings } from '../tenon-api.ts'",
    "import foo from '../tenon-api'",
  ]) {
    write(script, line)
    fails(() => check(a), /Menu.ts:1:.*tenon-api.ts/)
  }
  for (const line of [
    'wx.onShow(fn)',
    "globalThis['tt']?.login()",
    "window[('wx')]",
    'const {wx: host} = globalThis',
    "Reflect.get(globalThis, 'tt')",
    'globalThis[`wx`]',
  ]) {
    write(script, line)
    fails(() => check(a), /Host/)
  }
  fs.unlinkSync(script)
  fs.rmdirSync(a + '/assets/pages')
})
test('C | shared dependency removal, no-op and empty entry', () => {
  write(api, entry(['viewport']))
  sync(a, 'wechat')
  assert.deepEqual(
    fs
      .readdirSync(out)
      .filter((n) => !n.endsWith('.meta'))
      .sort(),
    ['bridge', 'core', 'device', 'viewport'],
  )
  write(api, entry(['sidebar']))
  sync(a, 'douyin')
  assert.deepEqual(
    fs
      .readdirSync(out)
      .filter((n) => !n.endsWith('.meta'))
      .sort(),
    ['bridge', 'launch', 'sidebar'],
  )
  write(api, entry(['lifecycle', 'ads']))
  sync(a)
  assert(fs.existsSync(out + '/core/index.ts'))
  write(api, "export type { RewardedAds as Ads } from './tenon/ads/index'\n")
  sync(a)
  check(a)
  assert(!fs.existsSync(out + '/lifecycle'))
  assert(fs.existsSync(out + '/core/index.ts'))
  const stamp = fs.statSync(out + '/core/index.ts').mtimeMs
  const time = fs.statSync(manifest).mtimeMs
  sync(a)
  assert.equal(fs.statSync(out + '/core/index.ts').mtimeMs, stamp)
  assert.equal(fs.statSync(manifest).mtimeMs, time)
  write(api, '')
  sync(a)
  check(a)
  assert(!fs.existsSync(out))
  assert(!fs.existsSync(out + '.meta'))
  fs.mkdirSync(out)
  fails(() => sync(a), /unmanaged/)
  fs.rmdirSync(out)
})
test('D | AST errors, import boundaries, cycles, missing adapter and UUID conflicts', () => {
  write(api, entry())
  sync(a)
  const before = inventory(out)
  const linked = out + '/linked'
  fs.symlinkSync(source, linked, process.platform === 'win32' ? 'junction' : 'dir')
  fails(() => sync(a), /symbolic link/)
  fs.unlinkSync(linked)
  for (const line of [
    "export * from './tenon/core/index'",
    "export { typo } from './tenon/core/index'",
    "export { bad } from './tenon/no/index'",
    "export { x } from '../bad'",
    "const name = import('a'+x)",
    'export {',
  ]) {
    write(api, line)
    fails(() => sync(a), /tenon-api.ts[:(]1/)
    assert.deepEqual(inventory(out), before)
  }
  write(api, entry())
  const core = source + '/modules/core/index.ts'
  const orig = read(core)
  for (const [line, re] of [
    ["import '../ads/index'", /core -> ads -> core|ads -> core -> ads/],
    ["import '../../other'", /Forbidden/],
    ["import 'node:fs'", /Forbidden/],
    ["import { typo } from '../config/index'", /typo/],
    ['wx.getSystemInfo()', /Host/],
  ]) {
    write(core, orig + '\n' + line)
    fails(() => sync(a), re)
    write(core, orig)
  }
  const driver = source + '/adapters/douyin/ads/driver.ts'
  fs.renameSync(driver, driver + '.bak.ts')
  fails(() => sync(a, 'douyin'), /Missing douyin/)
  fs.renameSync(driver + '.bak.ts', driver)
  write(api + '.meta', read(out + '/core/index.ts.meta'))
  fails(() => sync(a), /UUID conflict/)
  fs.unlinkSync(api + '.meta')
  const illegal = a + '/assets/bad.ts'
  for (const line of ["import './tenon/ads/index'", "import '@inchworld/tenon'", 'tt.onShow(fn)']) {
    write(illegal, line)
    fails(() => check(a), /tenon-api|Host/)
  }
  fs.unlinkSync(illegal)
  const scene = a + '/assets/old.prefab'
  write(scene, JSON.stringify({ __type__: shortId(json(out + '/ui/view.ts.meta').uuid) }))
  write(api, entry(['core']))
  fails(() => sync(a), /old.prefab still references/)
  write(api, entry())
  fs.unlinkSync(scene)
  assert.deepEqual(inventory(out), before)
})
test('D | refuse modified output, recover interrupted swap, guard lock and CLI', () => {
  const before = inventory(out)
  for (const file of [out + '/stranger', out + '/core/index.ts', out + '/core.meta']) {
    const old = fs.existsSync(file) ? read(file) : null
    write(file, 'custom')
    fails(() => sync(a), /expected/)
    assert.equal(read(file), 'custom')
    if (old === null) fs.unlinkSync(file)
    else write(file, old)
  }
  const dir = '.tenon/txn-' + randomUUID()
  fs.mkdirSync(a + '/' + dir)
  fs.renameSync(out, a + '/' + dir + '/old0')
  write(out + '/partial', 'interrupted')
  write(a + '/.tenon/pending.json', JSON.stringify({ dir, had: [true, true, true] }))
  fails(() => check(a), /Interrupted/)
  assert.equal(read(out + '/partial'), 'interrupted')
  sync(a)
  assert.deepEqual(inventory(out), before)
  fails(() => check(a, 'douyin'), /expected/)
  fails(() => bin(a, 'sync', 'web', 'foo'), /Usage/)
  fails(() => bin(a, 'sync', 'other'), /Expected/)
  const lock = a + '/package-lock.json',
    saved = read(lock)
  write(lock, saved.replaceAll(first, second))
  fails(() => check(a), /lock/)
  write(lock, saved)
  check(a)
})

test('npm GitHub shorthand matches only the official repository and locked SHA', () => {
  const name = '@inchworld/tenon'
  const key = 'node_modules/' + name
  const declaration = b + '/package.json'
  const lock = b + '/package-lock.json'
  const hidden = b + '/node_modules/.package-lock.json'
  const game = json(declaration),
    resolved = json(lock),
    installed = json(hidden)
  game.dependencies[name] = resolved.packages[''].dependencies[name] = 'github:inchworld/tenon#' + second
  write(declaration, JSON.stringify(game))
  for (const owner of ['other', 'inchworld']) {
    installed.packages[key].resolved = resolved.packages[key].resolved =
      'git+ssh://git@github.com/' + owner + '/tenon.git#' + second
    write(lock, JSON.stringify(resolved))
    write(hidden, JSON.stringify(installed))
    if (owner === 'other') fails(() => check(b), /package-lock/)
    else check(b)
  }
})
