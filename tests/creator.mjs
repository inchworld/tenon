import path from 'node:path'
import { checkEmittedCore } from './emitted.mjs'
import fs from 'node:fs'
import { unzipSync } from 'fflate'
import { spawnSync } from 'node:child_process'
import { temp, snapshots, game, entry, npm, git, commit } from './helpers.mjs'
import { pkg, write, json, read, digest } from '../tools/files.mjs'
import { shortId } from '../tools/sync.mjs'
import assert from 'node:assert/strict'

const editor = process.env.CREATOR
assert(editor, 'Set CREATOR to CocosCreator executable (3.8.8)')
const res = path.resolve(path.dirname(editor), 'resources')
const root = temp()
console.log('Creator test workspace', root)
write('.creator-test', root)
const { url, first, second } = snapshots(root)
const base = root + '/game'
game(base, url + first, entry())
for (const name of ['settings', 'tsconfig.json'])
  fs.cpSync(res + '/templates/empty-2d/' + name, base + '/' + name, { recursive: true })
const assets = base + '/assets/'
for (const example of ['settings', 'reward'])
  write(
    assets + example + '.ts',
    read(pkg + '/examples/' + example + '.ts').replaceAll(/\.\.\/modules\/\w+\/index/g, './tenon-api'),
  )
write(assets + 'Probe.ts', read(pkg + '/tests/creator/Probe.ts'))
write(assets + 'units.ts', 'export const units: Record<string,string> = {}\n')
const probe = '2ecb0155-15ac-4c41-bc66-2354dbf1670c'
const metadata = (uuid, importer = 'scene') =>
  JSON.stringify(
    {
      ver: importer === 'typescript' ? '4.0.24' : '1.1.50',
      importer,
      imported: true,
      uuid,
      files: importer === 'typescript' ? [] : ['.json'],
      subMetas: {},
      userData: {},
    },
    null,
    2,
  ) + '\n'
write(assets + 'Probe.ts.meta', metadata(probe, 'typescript'))
const db = res + '/resources/3d/engine/editor/assets/'
const scenes = ['First', 'Second'].map((name, i) => {
  const uuid = i ? 'e50d0fd9-9c0c-441b-bcdf-66c5993e9332' : 'd00d0fd9-9c0c-441b-bcdf-66c5993e9332'
  const scene = json(db + 'default_file_content/scene/scene-2d.scene')
  scene[0]._name = scene[1]._name = name
  scene[1]._id = uuid
  scene[2]._components.push({ __id__: scene.length })
  scene.push({ __type__: shortId(probe), node: { __id__: 2 }, _enabled: true, _id: 'f2ZHuPhv9GqqzxIHsMs0MJ' })
  write(assets + name + '.scene', JSON.stringify(scene, null, 2))
  write(assets + name + '.scene.meta', metadata(uuid))
  return { url: 'db://assets/' + name + '.scene', uuid }
})
for (const target of ['web', 'wechat', 'douyin']) {
  const config = json(pkg + '/tests/creator/' + target + '.json')
  write(
    base + '/config/' + target + '.json',
    JSON.stringify({ ...config, scenes, startScene: scenes[0].uuid }, null, 2),
  )
}
// A single quiet oscillator for the audio controls.
const tone = Buffer.alloc(44 + 16000)
tone.write('RIFF')
tone.writeUInt32LE(tone.length - 8, 4)
tone.write('WAVEfmt ', 8)
tone.writeUInt32LE(16, 16)
tone.writeUInt16LE(1, 20)
tone.writeUInt16LE(1, 22)
tone.writeUInt32LE(8000, 24)
tone.writeUInt32LE(16000, 28)
tone.writeUInt16LE(2, 32)
tone.writeUInt16LE(16, 34)
tone.write('data', 36)
tone.writeUInt32LE(16000, 40)
for (let i = 0; i < 8000; i++)
  tone.writeInt16LE(Math.round(400 * Math.sin((i * Math.PI * 220) / 4000)), 44 + i * 2)
write(assets + 'resources/tone.wav', tone)
console.log(npm(base, 'run', 'tenon', '--', 'sync', 'web'))
const panel = json(db + 'default_prefab/ui/Widget.prefab')
panel[0]._name = panel[1]._name = 'Panel'
panel[4] = {
  __type__: shortId(json(assets + 'tenon/ui/view.ts.meta').uuid),
  node: { __id__: 1 },
  _enabled: true,
  __prefab: { __id__: 5 },
}
write(assets + 'resources/Panel.prefab', JSON.stringify(panel, null, 2))
const before = digest(assets + 'resources/Panel.prefab')
function build(dir, target, mobile = false) {
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/@inchworld/tenon/tools/tenon.mjs',
      'build',
      target,
      'config/' + target + '.json',
      ...(mobile ? ['--preview', '--json'] : []),
    ],
    { cwd: dir, stdio: mobile ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' },
  )
  assert.equal(result.status, 0)
  if (mobile) assert.equal(JSON.parse(result.stdout).out, 'build/web')
  function verify(verb, ...args) {
    const flags = mobile ? ['--preview', '--json'] : []
    const output = npm(dir, '--silent', 'run', 'tenon', '--', verb, target, ...args, ...flags)
    if (mobile) assert.equal(JSON.parse(output).ok, true)
    console.log(output)
  }
  verify('check', '--out', 'build/' + target)
  if (mobile) assert.throws(() => npm(dir, 'run', 'tenon', '--', 'pack', target), /mode.ts|preview/)
  verify('pack')
  const file = fs.readdirSync(dir + '/releases').find((name) => name.startsWith(target + '-'))
  assert(file)
  assert.equal(file.includes('-preview-'), mobile)
  const zip = unzipSync(fs.readFileSync(dir + '/releases/' + file))
  checkEmittedCore(zip)
  assert(zip[target === 'web' ? 'index.html' : 'game.js'])
  assert(!Object.keys(zip).some((key) => key.endsWith('.map')))
  assert.equal(!!zip['openDataContext/index.js'], target === 'wechat')
  if (target === 'douyin') assert(Buffer.from(zip['game.js']).toString().includes('__tenonEntry'))
  if (target === 'web' && !mobile) {
    const preview = spawnSync(process.execPath, [pkg + '/tests/preview.cjs', dir + '/build/web'], {
      stdio: 'inherit',
    })
    assert.equal(preview.status, 0)
  }
}
git(base, 'init', '-q')
commit(base, 'before')
build(base, 'web')
assert(fs.existsSync(assets + 'tenon-api.ts.meta'))
npm(base, 'install', '@inchworld/tenon@' + url + second)
assert.equal(
  json(base + '/package-lock.json').packages['node_modules/@inchworld/tenon'].resolved.split('#')[1],
  second,
)
const head = commit(base, 'upgrade')
console.log('Game commit', head)
for (const target of ['web', 'mobile', 'wechat', 'douyin']) {
  const dir = root + '/' + target
  git(root, 'clone', '-q', base, dir)
  npm(dir, 'ci')
  if (target === 'mobile') {
    const file = dir + '/config/web.json',
      options = json(file)
    delete options.packages['web-desktop']
    options.platform = 'web-mobile'
    options.packages['web-mobile'] = { orientation: 'portrait' }
    write(file, JSON.stringify(options))
    commit(dir, 'mobile')
    build(dir, 'web', true)
    continue
  }
  build(dir, target)
  assert.equal(digest(dir + '/assets/resources/Panel.prefab'), before)
  if (target !== 'web') {
    const foreign = dir + '/build/' + target + '/subpackages/extra/sdk.js'
    write(foreign, target === 'wechat' ? 'tt.onShow(cb)' : 'wx.onShow(cb)')
    assert.throws(() => npm(dir, 'run', 'tenon', '--', 'pack', target), /extra|subpackages/)
    assert.throws(
      () => npm(dir, 'run', 'tenon', '--', 'check', target, '--out', 'build/' + target),
      /extra|subpackages/,
    )
    fs.unlinkSync(foreign)
    fs.rmdirSync(path.dirname(foreign))
    fs.rmdirSync(path.dirname(path.dirname(foreign)))
    console.log('Rejected contaminated subpackage', target)
    console.log(npm(dir, 'run', 'tenon', '--', 'check', target, '--out', 'build/' + target))
  }
}
