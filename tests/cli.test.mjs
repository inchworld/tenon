import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry } from './helpers.mjs'
import { write, read, json, digest, inventory, pkg, walk, slash } from '../tools/files.mjs'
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
function fails(fn, pattern, code) {
  assert.throws(fn, (error) => {
    assert.match(String(error.stderr), pattern)
    assert.match(error.stderr, /^Code: E_\w+$/m)
    assert.match(error.stderr, /^Fix: \S/m)
    if (code) assert(error.stderr.includes('Code: ' + code), error.stderr)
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
test('I/O | check each source and output once, recheck bytes and UUIDs on the next run', async (t) => {
  const { a, api, source, out } = fixture()
  const { run } = await import(pathToFileURL(source + '/tools/sync.mjs'))
  const cwd = process.cwd()
  process.chdir(a)
  t.after(() => process.chdir(cwd))
  const core = source + '/modules/core/index.ts'
  const meta = core + '.meta'
  for (const file of [api, core, meta]) write(file, '\uFEFF' + read(file))
  const plan = run('web', true)
  assert.equal(plan.entry, digest(api))
  assert.equal(plan.files['core/index.ts'], digest(core))
  assert.equal(plan.files['core/index.ts.meta'], digest(meta))
  const reads = t.mock.method(fs, 'readFileSync')
  const stats = t.mock.method(fs, 'lstatSync')
  for (const sync of [false, true]) {
    reads.mock.resetCalls()
    stats.mock.resetCalls()
    run('web', sync)
    const paths = reads.mock.calls.map((call) => slash(String(call.arguments[0])))
    for (const file of ['assets/tenon-api.ts', slash(core), slash(meta), 'assets/tenon/core/index.ts.meta'])
      assert.equal(paths.filter((p) => p === file).length, 1, file)
    assert(!stats.mock.calls.some((call) => call.arguments[0] === 'assets/tenon/core/index.ts'))
  }
  // A BOM-only edit changes the digest without changing the parsed value or UUID.
  write(meta, read(meta))
  assert.throws(() => run('web'), /core\/index.ts.meta: expected/)
  run('web', true)
  const before = inventory(out)
  write(meta, JSON.stringify({ ...json(meta), uuid: randomUUID() }))
  assert.throws(() => run('web', true), /UUID changed/)
  assert.deepEqual(inventory(out), before)
})
test('I/O | inspect serialized bodies only for missing scripts or removed resources', async (t) => {
  const { a, api, source } = fixture()
  const { run } = await import(pathToFileURL(source + '/tools/sync.mjs'))
  const cwd = process.cwd()
  process.chdir(a)
  t.after(() => process.chdir(cwd))
  const files = ['Main.scene', 'Panel.prefab', 'Clip.anim', 'Data.asset', 'Config.json']
  const empty = '{"__type__":"cc.Node"}'
  for (const file of files) write('assets/' + file, empty)
  const reads = t.mock.method(fs, 'readFileSync')
  const lists = t.mock.method(fs, 'readdirSync')
  function measure(sync, preview, expected) {
    reads.mock.resetCalls()
    lists.mock.resetCalls()
    run('web', sync, preview)
    const paths = (spy) => spy.mock.calls.map((call) => slash(String(call.arguments[0])))
    const bodies = paths(reads).filter((file) => files.some((name) => file.endsWith('/' + name)))
    assert.deepEqual(bodies.sort(), expected.map((name) => 'assets/' + name).sort())
    assert(!paths(reads).some((file) => file.endsWith('/preview.ts.meta')))
    const modules = paths(lists).filter((dir) => dir.startsWith(slash(source) + '/modules'))
    assert(modules.includes(slash(source) + '/modules/ui'))
    assert.equal(modules.length, new Set(modules).size, 'list each module directory once per run')
  }
  write(api, entry())
  for (const preview of [false, true]) {
    measure(true, preview, [])
    measure(false, preview, [])
  }
  // Even a full entry can drop a resource after a package upgrade.
  const old = source + '/modules/ui/Old.prefab'
  const uuid = randomUUID()
  write(old, '[]')
  write(old + '.meta', JSON.stringify({ uuid }))
  measure(true, false, [])
  fs.unlinkSync(old)
  fs.unlinkSync(old + '.meta')
  const panel = 'assets/Panel.prefab'
  write(panel, JSON.stringify({ __uuid__: uuid }).replace('-', '\\u002d'))
  assert.throws(() => run('web', true), /Panel.prefab still references ui\/Old.prefab.meta/)
  write(panel, JSON.stringify({ custom: uuid }))
  assert.throws(() => run('web', true), /Panel.prefab still references ui\/Old.prefab.meta/)
  write(panel, empty)
  measure(true, false, files)
  measure(false, false, [])
  write(api, entry(['core']))
  measure(true, false, files)
  measure(false, false, files)
})
test('fresh checkout | check unselected component references even without a previous manifest', () => {
  const { a, source, api, out, manifest } = fixture()
  const uuid = json(source + '/modules/ui/view.ts.meta').uuid
  const type = shortId(uuid)
  const escaped = '\\u00' + type.charCodeAt(0).toString(16) + type.slice(1)
  const panel = a + '/assets/Panel.prefab'
  for (const data of [
    ...[uuid, type, shortId(uuid, 2)].map((__type__) =>
      JSON.stringify([{ __type__: 'cc.Prefab' }, { __type__ }], null, 2),
    ),
    JSON.stringify({ __uuid__: uuid }).replace('__uuid__', '\\u005f_uuid__'),
    JSON.stringify({ __type__: type }).replace(type, escaped),
  ]) {
    write(panel, data)
    fails(() => sync(a), /Panel.prefab still references ui\/view.ts.meta/)
    assert(!fs.existsSync(out))
    assert(!fs.existsSync(manifest))
  }
  const device = shortId(json(source + '/modules/device/index.ts.meta').uuid, 2)
  write(panel, JSON.stringify({ __uuid__: device }).replace('/', '\\/'))
  fails(() => sync(a), /Panel.prefab still references device\/index.ts.meta/)
  // Text, preview-only source files and ordinary UUID fields are not Tenon components.
  write(
    panel,
    JSON.stringify({
      __type__: shortId(randomUUID()),
      text: JSON.stringify({ __type__: uuid }),
      id: type,
      escaped: { __type__: escaped },
      preview: { __type__: json(source + '/modules/preview/preview.ts.meta').uuid },
      mode: { __uuid__: json(source + '/modules/environment/preview.ts.meta').uuid },
    }),
  )
  sync(a)
  check(a)
  const before = inventory(out)
  const scene = a + '/assets/Main.scene'
  write(scene, JSON.stringify([{ __type__: type }]))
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
  write(a + '/assets/Tenon.meta', '{}')
  fails(() => sync(a), /case conflict/, 'E_CASE_CONFLICT')
  fs.unlinkSync(a + '/assets/Tenon.meta')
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
  for (const [line, re, code] of [
    ["import '../ads/index'", /core -> ads -> core|ads -> core -> ads/, 'E_MODULE_CYCLE'],
    ["import '../../other'", /Forbidden/, 'E_IMPORT_BOUNDARY'],
    ["import 'node:fs'", /Forbidden/, 'E_IMPORT_BOUNDARY'],
    ["import { typo } from '../config/index'", /typo/, 'E_GRAPH_TYPE'],
    ['wx.getSystemInfo()', /Host/, 'E_HOST_ACCESS'],
  ]) {
    write(core, orig + '\n' + line)
    fails(() => sync(a), re, code)
    write(core, orig)
  }
  const driver = source + '/adapters/douyin/ads/driver.ts'
  fs.renameSync(driver, driver + '.bak.ts')
  fails(() => sync(a, 'douyin'), /Missing douyin/, 'E_MISSING_DRIVER')
  fs.renameSync(driver + '.bak.ts', driver)
  write(api + '.meta', read(out + '/core/index.ts.meta'))
  fails(() => sync(a), /UUID conflict/, 'E_UUID')
  write(api + '.meta', '{"uuid":"broken"}')
  fails(() => sync(a), /invalid UUID/, 'E_UUID')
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
  fails(() => sync(a), /old.prefab still references/, 'E_ASSET_REFERENCE')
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
  fails(() => check(a, 'douyin'), /tenon sync douyin/, 'E_MANIFEST')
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
