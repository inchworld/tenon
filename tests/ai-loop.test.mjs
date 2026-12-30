import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { temp, snapshots, game, entry, npm } from './helpers.mjs'
import { read, write, json, pkg } from '../tools/files.mjs'

// One self-contained loop an AI session can repeat: discover -> paste exports -> sync -> check ->
// doctor -> typecheck -> a Node behavioral test that imports the installed @inchworld/tenon/testing.
const root = temp()
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

const run = (cwd, args) => {
  try {
    return {
      status: 0,
      stdout: execFileSync(args[0], args.slice(1), {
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

const { first, url } = snapshots(root)
const template = root + '/template'
game(template, url + first, entry(['storage', 'platform']))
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
const dir = root + '/game'
fs.cpSync(template, dir, { recursive: true })
const bin = (...args) =>
  run(dir, [process.execPath, 'node_modules/@inchworld/tenon/tools/tenon.mjs', ...args])

test('AI loop | a game can go from list to a passing behavioral test with only CLI output', () => {
  // 1. Discover modules and their limits from the catalog.
  const listed = JSON.parse(bin('list', '--json').stdout)
  assert.equal(listed.version, json(pkg + '/package.json').version)
  const ads = listed.modules.find((item) => item.id === 'ads')
  assert.deepEqual(ads.support, { web: 'preview', wechat: 'native', douyin: 'native' })
  assert.equal(bin('sync', 'web').status, 0)
  assert(!fs.existsSync(dir + '/assets/tenon/core'))
  const minimal = run(dir, [
    process.execPath,
    '--input-type=module',
    '-e',
    `
    import assert from 'node:assert/strict'
    import { loadTenon } from '@inchworld/tenon/testing'
    const use = loadTenon()
    assert.equal(use.source, 'game')
    assert.equal(use.target, 'web')
    assert.equal(use.preview, false)
    assert.throws(()=>loadTenon({target:'wechat',preview:true}),{code:'E_SYNC_MODE',fix:'Run: tenon sync wechat --preview'})
    assert.throws(()=>loadTenon({preview:true}),{code:'E_SYNC_MODE'})
    assert.equal(use('storage').createStorage, use('tenon-api').createStorage)
    assert.throws(() => use('core'), /tenon sync web/)
  `,
  ])
  assert.equal(minimal.status, 0, minimal.stderr)

  // 2. Read the module contract and copy the paste-ready export lines into tenon-api.ts.
  const apiFile = dir + '/assets/tenon-api.ts'
  write(apiFile, read(apiFile) + "export type { AdsConfig } from './tenon/ads/index'\n")
  const explained = JSON.parse(bin('explain', 'ads', '--json').stdout)
  assert(explained.limits.length > 0)
  assert.equal(explained.installedInGame, true)
  assert(explained.exports.some((item) => item.name === 'createAds' && item.signature))
  const text = bin('explain', 'ads', '--full').stdout
  const paste = text
    .slice(text.indexOf('paste into assets/tenon-api.ts:'))
    .split('\n')
    .slice(1)
    .filter(Boolean)
  assert.equal(paste.length, 2)
  assert.deepEqual(
    paste.map((line) => line.trim()),
    explained.paste,
  )
  assert.doesNotMatch(paste.join('\n'), /AdsConfig/)
  write(apiFile, read(apiFile) + paste.map((line) => line.trim()).join('\n') + '\n')
  const afterPaste = JSON.parse(bin('explain', 'ads', '--json').stdout)
  assert.equal(afterPaste.installedInGame, true)
  assert(afterPaste.exported.includes('createAds'))
  assert.deepEqual(afterPaste.paste, [])
  assert.doesNotMatch(bin('explain', 'ads').stdout, /paste into/)

  // 3. Use the exported API in game code.
  write(
    dir + '/assets/Game.ts',
    "import { createAds, type RewardedResult } from './tenon-api'\nexport const ads = createAds({ mode: 'real', units: { bonus: 'unit' } })\nexport async function reward(): Promise<RewardedResult> { return ads.showRewarded('bonus') }\n",
  )

  // 4. Sync, check and confirm health with doctor before touching the engine.
  assert.equal(bin('sync', 'web').status, 0)
  assert.equal(bin('check', 'web').status, 0)
  const healthy = bin('doctor', 'web', '--json')
  assert.equal(healthy.status, 0, healthy.stdout + healthy.stderr)
  assert.equal(JSON.parse(healthy.stdout).ok, true)
  const typed = bin('typecheck', '--json')
  assert.equal(typed.status, 0, typed.stdout + typed.stderr)
  assert.equal(JSON.parse(typed.stdout).ok, true)

  // 5. A broken edit is reported with a stable code and a concrete fix.
  write(dir + '/assets/Bad.ts', "import '@inchworld/tenon'\n")
  const broken = bin('check', 'web', '--json')
  assert.equal(broken.status, 1)
  const error = JSON.parse(broken.stderr)
  assert.equal(error.code, 'E_IMPORT_BOUNDARY')
  assert.match(error.fix, /tenon-api/)
  fs.rmSync(dir + '/assets/Bad.ts')

  // 6. Node behavioral test against the synced game: the game uses its own modules, the
  // installed package provides hosts and the loader.
  assert.equal(bin('sync', 'wechat').status, 0)
  write(
    dir + '/behavior.mjs',
    `import assert from 'node:assert/strict'
import { loadTenon, createHost, flush } from '@inchworld/tenon/testing'

{
  const { env, control } = createHost('wechat')
  const use = loadTenon({ env })
  assert.equal(use.source, 'game')
  assert.equal(use.target,'wechat')
  assert.equal(use('platform').platform.target, use.target)
  const { ads, reward } = use('./assets/Game.ts')
  assert.equal(ads.isSupported('bonus'), true)
  const done = reward()
  assert.equal((await reward()).status,'busy')
  await flush()
  control.completeVideo(true)
  assert.equal((await done).status, 'completed')
  const cancelled = reward()
  await flush()
  control.completeVideo(false)
  assert.equal((await cancelled).status, 'cancelled')
  const storage = use('storage').createStorage('loop')
  const slot = storage.slot('best', { version: 1, valid: (v) => Number.isSafeInteger(v) })
  slot.write(42)
  assert.equal(slot.read().value, 42)
  console.log('reward and storage verified')
}
`,
  )
  // Nested --test inherits NODE_TEST_CONTEXT and can exit 0 without running any files.
  const behavior = run(dir, [process.execPath, 'behavior.mjs'])
  assert.equal(behavior.status, 0, behavior.stdout + behavior.stderr)
  assert.equal(behavior.stdout.trim(), 'reward and storage verified')

  // 7. Exercise the synced preview and compare with explicit package mode.
  assert.equal(bin('sync', 'wechat', '--preview').status, 0)
  const preview = run(dir, [
    process.execPath,
    '--input-type=module',
    '-e',
    `import { loadTenon, createHost } from '@inchworld/tenon/testing'
import assert from 'node:assert/strict'
assert.throws(()=>loadTenon({preview:false}),{code:'E_SYNC_MODE'})
for (const opts of [{},{target:'wechat',source:'package',preview:true}]) {
  const use = loadTenon({ ...opts, env: createHost('wechat', { envVersion: 'develop' }).env })
  assert.equal(use.preview,true)
  assert.equal(use('environment').previewBuild,true)
  const ads = use('ads').createAds({ mode: 'mock', units: { bonus: '' } })
  assert.equal((await ads.showRewarded('bonus')).status,'completed')
}
console.log('completed')
`,
  ])
  assert.equal(preview.status, 0, preview.stderr)
  assert.equal(preview.stdout.trim(), 'completed')

  // 8. The game entry is still valid after switching back to web.
  assert.equal(bin('sync', 'web').status, 0)
  assert.equal(bin('doctor', 'web', '--json').status, 0)
})

// Independent game and entry. Follow search and explain results from the installed
// CLI only. Measure what a caller has to read, including the diagnosis and retry.
test('AI task | discover, integrate and restore a once-per-round reward', () => {
  const project = root + '/bonus'
  fs.cpSync(template, project, { recursive: true })
  write(project + '/assets/tenon-api.ts', '')
  const stats = { commands: 0, discoveryBytes: 0, repairs: 0 }
  function ask(...args) {
    const result = run(project, [
      process.execPath,
      'node_modules/@inchworld/tenon/tools/tenon.mjs',
      ...args,
      '--json',
    ])
    stats.commands++
    if (['search', 'explain'].includes(args[0])) stats.discoveryBytes += Buffer.byteLength(result.stdout)
    if (result.status !== 0) {
      assert.equal(result.stdout, '')
      return JSON.parse(result.stderr)
    }
    return JSON.parse(result.stdout)
  }
  const api = []
  for (const [query, file] of [
    ['激励视频', 'Ads'],
    ['自动存档', 'Save'],
  ]) {
    const match = ask('search', query, '--target', 'wechat').modules[0]
    const help = ask('explain', match.id)
    assert(help.usage && help.paste, JSON.stringify(help))
    api.push(...help.examplePaste)
    write(project + '/assets/tenon-api.ts', api.join('\n') + '\n')
    write(project + '/assets/' + file + '.ts', help.usage)
  }
  write(
    project + '/assets/Game.ts',
    `
    import {setupReward} from './Ads'
    import {openProgress} from './Save'
    export async function start() {
      const video=setupReward('test-unit')
      const progress=await openProgress()
      let round={eligible:true}
      return {
        restart() { round={eligible:true} },
        coins:()=>progress.save.get('coins'),
        async collect(){
          const current=round
          if(!current.eligible || !await video.play() || current!==round || !current.eligible) return false
          current.eligible=false
          progress.addCoins(10)
          return true
        },
        close(){video.dispose(); progress.dispose()}
      }
    }
  `,
  )
  write(
    project + '/tests/bonus.mjs',
    `
    import assert from 'node:assert/strict'
    import {loadTenon,createHost,flush} from '@inchworld/tenon/testing'
    const target=process.env.TENON_TARGET
    const {env,control}=createHost(target)
    const open=()=>loadTenon({target,env})('./assets/Game.ts').start()
    const game=await open()
    let pending=game.collect()
    await flush()
    assert.equal(await game.collect(),false)
    control.completeVideo(false)
    assert.equal(await pending,false)
    pending=game.collect()
    await flush()
    game.restart()
    control.completeVideo(true)
    assert.equal(await pending,false)
    assert.equal(game.coins(),0)
    pending=game.collect()
    await flush()
    control.completeVideo(true)
    assert.equal(await pending,true)
    assert.equal(await game.collect(),false)
    assert.equal(game.coins(),10)
    game.close()
    const restored=await open()
    assert.equal(restored.coins(),10)
    restored.close()
    console.log(target+' reward verified')
  `,
  )
  for (const target of ['wechat', 'douyin']) {
    for (const verb of ['sync', 'check']) {
      const result = ask(verb, target)
      assert(result.ok, JSON.stringify(result))
    }
    let health = ask('doctor', target)
    if (!health.ok) {
      assert.equal(health.code, 'E_MISSING_CREATOR_TYPES')
      assert.match(health.fix, /@cocos\/creator-types\/engine/)
      npm(project, 'install', '-D', '@cocos/creator-types@3.8.8')
      const config = json(project + '/tsconfig.json')
      config.compilerOptions.types = ['@cocos/creator-types/engine']
      write(project + '/tsconfig.json', JSON.stringify(config))
      stats.repairs++
      health = ask('doctor', target)
    }
    assert(health.ok, JSON.stringify(health))
    const types = ask('typecheck')
    assert(types.ok, JSON.stringify(types))
    const result = execFileSync(process.execPath, ['tests/bonus.mjs'], {
      cwd: project,
      env: { ...process.env, TENON_TARGET: target },
      windowsHide: true,
      encoding: 'utf8',
    })
    assert.equal(result.trim(), target + ' reward verified')
  }
  console.log('AI reward task', stats)
  assert.equal(stats.repairs, 1)
  assert(stats.discoveryBytes < 16000)
})

test('AI task | compile all minimal examples using just the suggested imports', () => {
  const code = `
    import fs from 'node:fs'
    import {catalog, find, installed} from './node_modules/@inchworld/tenon/tools/catalog.mjs'
    const data=catalog()
    const api='assets/tenon-api.ts'
    fs.writeFileSync(api,'')
    for(const {id} of data.modules) {
      const help=find(id,data,installed())
      fs.appendFileSync(api,help.examplePaste.join('\\n')+'\\n')
      fs.writeFileSync('assets/example-'+id+'.ts',help.usage)
    }
  `
  const examples = root + '/snippets'
  fs.cpSync(template, examples, { recursive: true })
  npm(examples, 'install', '-D', '@cocos/creator-types@3.8.8')
  const config = json(examples + '/tsconfig.json')
  Object.assign(config.compilerOptions, {
    types: ['@cocos/creator-types/engine'],
    experimentalDecorators: true,
  })
  write(examples + '/tsconfig.json', JSON.stringify(config))
  const generate = run(examples, [process.execPath, '--input-type=module', '-e', code])
  assert.equal(generate.status, 0, generate.stderr)
  for (const args of [['sync', 'web'], ['check', 'web'], ['typecheck']]) {
    const result = run(examples, [process.execPath, 'node_modules/@inchworld/tenon/tools/tenon.mjs', ...args])
    assert.equal(result.status, 0, result.stderr)
  }
})
