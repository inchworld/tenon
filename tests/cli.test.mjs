import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry } from './helpers.mjs'
import { write, read, json, inventory, pkg, walk } from '../tools/files.mjs'
import { shortId } from '../tools/sync.mjs'
// Exercise the installed CLI directly. install.test.mjs also checks the npm bin.
const bin = (cwd, ...args) =>
  execFileSync(process.execPath, ['node_modules/@inchworld/tenon/tools/tenon.mjs', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
  })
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
// Copy a pristine install for every case. No test depends on another test's output.
const template = root + '/template'
let versions
function fixture() {
  if (!versions) {
    versions = snapshots(root)
    game(template, versions.url + versions.first, entry(['core']))
  }
  const a = root + '/' + randomUUID()
  fs.cpSync(template, a, { recursive: true, filter: (file) => !file.endsWith('.bin') })
  return {
    a,
    source: a + '/node_modules/@inchworld/tenon',
    api: a + '/assets/tenon-api.ts',
    out: a + '/assets/tenon',
    manifest: a + '/.tenon/manifest.json',
    first: versions.first,
    second: versions.second,
  }
}
test('UUID | existing paths retain their published Creator identities', () => {
  const { base, ids } = json(pkg + '/tests/uuids.json')
  for (const dir of ['modules', 'adapters'])
    walk(pkg + '/' + dir, (_, rel) => {
      if (rel.endsWith('.meta')) assert(ids[dir + '/' + rel], 'Unregistered UUID: ' + dir + '/' + rel)
    })
  for (const [file, id] of Object.entries(ids))
    assert.equal(json(pkg + '/' + file).uuid, id, file + ': restore UUID from ' + base)
})
test('fresh checkout | check unselected component references even without a previous manifest', () => {
  const { a, source, api, out, manifest } = fixture()
  const uuid = json(source + '/modules/ui/view.ts.meta').uuid
  const panel = a + '/assets/Panel.prefab'
  for (const type of [uuid, shortId(uuid), shortId(uuid, 2)]) {
    write(panel, JSON.stringify([{ __type__: 'cc.Prefab' }, { __type__: type }], null, 2))
    fails(() => sync(a), /Panel.prefab still references ui\/view.ts.meta/)
    assert(!fs.existsSync(out))
    assert(!fs.existsSync(manifest))
  }
  // Text, another project's component and ordinary UUID fields are not Tenon components.
  write(panel, JSON.stringify({ __type__: shortId(randomUUID()), text: uuid, id: shortId(uuid) }))
  sync(a)
  check(a)
  const before = inventory(out)
  const scene = a + '/assets/Main.scene'
  write(scene, JSON.stringify([{ __type__: shortId(uuid) }]))
  fails(() => check(a), /Main.scene still references ui\/view.ts.meta/)
  fails(() => sync(a), /Main.scene still references ui\/view.ts.meta/)
  assert.deepEqual(inventory(out), before)
  write(api, entry(['core', 'ui']))
  sync(a)
  check(a)
  assert.equal(json(out + '/ui/view.ts.meta').uuid, uuid)
})
test('game | check public imports before writing, allow channel data and reject host access', () => {
  const { a, api, out } = fixture()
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
  const { a, api, out, manifest } = fixture()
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
  const { a, api, out, source } = fixture()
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
  const { a, out, first, second } = fixture()
  sync(a)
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
  const { a: b, first } = fixture()
  sync(b)
  const name = '@inchworld/tenon'
  const key = 'node_modules/' + name
  const declaration = b + '/package.json'
  const lock = b + '/package-lock.json'
  const hidden = b + '/node_modules/.package-lock.json'
  const game = json(declaration),
    resolved = json(lock),
    installed = json(hidden)
  game.dependencies[name] = resolved.packages[''].dependencies[name] = 'github:inchworld/tenon#' + first
  write(declaration, JSON.stringify(game))
  for (const owner of ['other', 'inchworld']) {
    installed.packages[key].resolved = resolved.packages[key].resolved =
      'git+ssh://git@github.com/' + owner + '/tenon.git#' + first
    write(lock, JSON.stringify(resolved))
    write(hidden, JSON.stringify(installed))
    if (owner === 'other') fails(() => check(b), /package-lock/)
    else check(b)
  }
})
