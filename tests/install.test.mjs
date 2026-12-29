import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry, npm } from './helpers.mjs'
import { write, read, json, digest, inventory, pkg } from '../tools/files.mjs'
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
  const examples = [
    'start',
    'reward',
    'settings',
    'release',
    'migrate',
    'leaderboard',
    'autosave',
    'optimization',
    'runtime',
  ]
  for (const file of examples)
    write(
      a + '/assets/' + file + '.ts',
      read(source + '/examples/' + file + '.ts').replaceAll(/\.\.\/modules\/[\w-]+\/index/g, './tenon-api'),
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
})
