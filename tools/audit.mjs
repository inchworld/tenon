import { execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { json, read, digest, hash, stat, inventory, compare, write, expect, slash, pkg } from './files.mjs'

export const platforms = { web: 'web-desktop', wechat: 'wechatgame', douyin: 'bytedance-mini-game' }
const report = (target) => '.tenon/build-' + target + '.json'
const head = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const canonical = (p) => slash(path.resolve(p))
const normalize = (s) => s.replaceAll('\r\n', '\n').replace(/^\uFEFF/, '')
// Map-less Creator 3.8.8 startup scripts from clean empty-2d exports (LF).
const mini = {
  'src/import-map.js': 'f3cf39bc861d3a2ffd0bfc7d2e7df4397e54d13f71d3f74fbe213219e728bbdc',
  'src/polyfills.bundle.js': 'cb588d11797e0ca56123d979812db39c8b38dd01c5a6761b2aa5f79cb1d4c701',
  'src/system.bundle.js': '2d338faf455a3a4bc88ed5e4bda20bc0d24df69336d742d27da0a6f15230779e',
}
const templates = {
  web: {
    'index.js': '3f45e362e55d72cf38698a6824c4750f86b1793e41f5c94dab5bf2e67752964b',
    'src/polyfills.bundle.js': 'f1e4ced3322168d6b9915e782e4c1cf1055d75f66f2b38e7fcd60f48cf89082b',
    'src/system.bundle.js': 'cf025737bde3d54320ba845075a219f696f38894f71c95c178027d00881bf01e',
  },
  wechat: {
    ...mini,
    'engine-adapter.js': '284bcfac51f9b33373e2c751ac9678dd6cd365c386c93fe831f9516ee8c920f8',
    'web-adapter.js': 'ab0cbf5c7485c9024d42c892ba3c111e51701b539420bb54d2be38e0fd23d14e',
    'game.js': '32a997ceb72b71efbc26553d820d1a2de26115a5b00ac48917351ca5ab68c5a3',
    'first-screen.js': 'ff5e1afcc7ffcf0bb11f343107cee2b300c13c9c2314ca55333cb86a58c6097c',
  },
  douyin: {
    ...mini,
    'engine-adapter.js': 'bfe8e50e889ac1b146390cba08881a6f5846b5ddc9f36e1b6c4b0b01da5ae176',
    'web-adapter.js': '22d5edc66652bac09f228210735a21d9007a70a623d3a4d46cff592ee5f1e552',
    'game.js': 'e6d44d0f0d996f567a1b2b0df63e8b349ea141c543a72bc41453bd732b81806f',
  },
}
// Only include pinned host scripts for capabilities selected by this game's entry.
function extras(plan) {
  const early =
    plan.target === 'douyin' && plan.files['launch/driver.ts']
      ? normalize(read(pkg + '/adapters/douyin/launch/early.js')).trim() + '\n'
      : ''
  const rank =
    plan.target === 'wechat' && plan.files['rank/driver.ts']
      ? normalize(read(pkg + '/adapters/wechat/rank/bind.js')) +
        '\n' +
        normalize(read(pkg + '/adapters/wechat/rank/open.js'))
      : ''
  return { early, rank }
}
export function installExtras(out, plan) {
  const { early, rank } = extras(plan)
  if (early) {
    const script = out + '/game.js'
    expect(
      stat(script)?.isFile() && hash(normalize(read(script))) === templates.douyin['game.js'],
      'Unexpected launch template',
    )
    write(script, early + read(script))
  }
  if (rank) {
    const config = out + '/game.json'
    expect(stat(config)?.isFile(), 'Missing game.json')
    const data = json(config)
    expect(!data.openDataContext && !stat(out + '/openDataContext'), 'Open data domain already configured')
    data.openDataContext = 'openDataContext'
    write(config, JSON.stringify(data, null, 2))
    write(out + '/openDataContext/index.js', rank)
  }
}
function trace(out, plan, files, bridge, platform) {
  const { early, rank } = extras(plan)
  const target = plan.target
  const settings = json(out + '/src/settings.json')
  expect(
    settings.CocosEngine === '3.8.8' &&
      (platform === platforms[target] || (target === 'web' && platform === 'web-mobile')) &&
      settings.engine.platform === platform &&
      settings.engine.debug === false,
    out +
      '/src/settings.json: expected Creator 3.8.8 ' +
      platform +
      ', actual ' +
      settings.CocosEngine +
      ' ' +
      settings.engine.platform,
  )
  const bootstrap = {
    'application.js': '359f85dd922e2568aa991af95a5c356a0102042c8918252987bfbd37f2153eb2',
    ...templates[target],
    ...(platform === 'web-mobile'
      ? { 'index.js': '4317cb547b4d105f69346b925d961df7f951002fd5a4aaae807a361aa1ad49cd' }
      : {}),
  }
  for (const rel of Object.keys(bootstrap)) expect(files[rel], out + ': missing ' + rel)
  if (target !== 'web') {
    const config = json(out + '/project.config.json')
    const game = json(out + '/game.json')
    if (rank)
      expect(
        game.openDataContext === 'openDataContext' && files['openDataContext/index.js'],
        'Missing rank domain',
      )
    expect(
      (target === 'wechat') === (config.compileType === 'game'),
      out + ': project.config.json does not match ' + target,
    )
    expect(
      !Object.keys(game.plugins ?? {}).length && !Object.keys(config.plugins ?? {}).length,
      'Unverified external plugins',
    )
    for (const item of game.subpackages ?? game.subPackages ?? [])
      expect(files[item.root.replace(/\/$/, '')] === 'dir', 'Missing subpackage ' + item.root)
  }
  const sources = {},
    engineStrings = []
  const foreign =
    target === 'wechat' ? /\btt\s*[.[]/ : target === 'douyin' ? /\bwx\s*[.[]/ : /\b(?:wx|tt)\s*[.[]/
  const forbidden =
    target === 'wechat'
      ? /douyin|bytedance|tt[-.]sdk/i
      : target === 'douyin'
        ? /wechat|weixin|wx[-.]sdk/i
        : /wechat|weixin|douyin|bytedance/i
  for (const [rel, type] of Object.entries(files)) {
    const file = out + '/' + rel
    expect(
      !forbidden.test(rel) && !/(^|\/)(tests?|mock|plugins?|sdk)([./_-]|$)/i.test(rel),
      file + ': unverified channel, plugin or test input',
    )
    if (type === 'dir') continue
    if (/\.map$/.test(rel)) expect(files[rel.slice(0, -4)], file + ': orphan map')
    if (!/\.[cm]?js$/i.test(rel)) {
      if (/\.json$/.test(rel) && !rel.startsWith('assets/') && !rel.startsWith('.runtime-bridge/'))
        expect(!forbidden.test(read(file)), file + ': foreign config')
      continue
    }
    const code = read(file)
    if (rank && rel === 'openDataContext/index.js') {
      expect(normalize(code) === rank, 'Unexpected open data script')
      continue
    }
    if (bootstrap[rel]) {
      let template = normalize(code)
      if (early && rel === 'game.js') {
        expect(template.startsWith(early), 'Missing early entry listener')
        template = template.slice(early.length)
      }
      // The built-in WeChat bridge writes a per-build policy. The build record
      // retains the complete file digest, including this dynamic section.
      if (rel === 'game.js' && target === 'wechat' && bridge && files['.runtime-bridge/config.snapshot.json'])
        template = template.replace(
          /^\/\* RB_POLICY_1 \d+ [a-f0-9]{64} \*\/\n[^\n]+\n\/\* RB_POLICY_END_1 \*\/\n/,
          '',
        )
      expect(hash(template) === bootstrap[rel], file + ': unverified Creator startup script for ' + target)
      continue
    }
    if (/^cocos-js\/[^/]+\.js$/.test(rel)) {
      const map = json(file + '.map')
      expect(
        map.version === 3 &&
          (map.sources.length || rel === 'cocos-js/cc.js') &&
          map.sources.every((name) =>
            /\/3\.8\.8\/(resources\/resources\/3d\/engine\/|external:emscripten\/)/.test(name),
          ),
        file + ': unverified engine sources',
      )
      if (/\b(?:wx|tt)\b/.test(code)) engineStrings.push(rel)
      continue
    }
    expect(files[rel + '.map'], file + ': unverified script, missing source map')
    const map = json(file + '.map')
    // 3.8.8 emits this exact registration wrapper for a bundle with no scripts.
    const bundle = /^assets\/([\w-]+)\/index\.js$/.exec(rel)?.[1]
    if (
      bundle &&
      map.version === 3 &&
      map.sources?.length === 0 &&
      hash(normalize(code).replaceAll(bundle, 'BUNDLE')) ===
        '497d356816a26d034767f8ef3c0a28f7687e82e0469f1544abec088f5db6d3b5'
    )
      continue
    expect(map.version === 3 && map.sources?.length && map.mappings, file + ': missing mappings')
    const inputs = []
    for (const [i, raw] of map.sources.entries()) {
      const name = slash(decodeURIComponent(raw))
      if (name.includes('/cce:/internal/') || name.includes('/3d/engine/editor/assets/')) continue
      const prefix = canonical('assets') + '/'
      const start = name.lastIndexOf(prefix)
      expect(start >= 0, file + ': unknown source ' + name)
      const key = name.slice(start + prefix.length)
      expect(
        !key.includes('..') &&
          !/(^|\/)(tests?|mock|sdk|plugins?)([./_-]|$)/i.test(key) &&
          !forbidden.test(key),
        file + ': invalid source ' + key,
      )
      if (key.startsWith('tenon/')) expect(plan.files[key.slice(6)], file + ': undeclared ' + key)
      const content = map.sourcesContent?.[i]
      expect(
        content != null && normalize(content) === normalize(read('assets/' + key)),
        file + ': source mismatch ' + key,
      )
      expect(!foreign.test(content), file + ': foreign host in ' + key)
      inputs.push(key)
    }
    sources[rel] = inputs
  }
  const mapped = new Set(Object.values(sources).flat())
  for (const key of Object.keys(plan.files))
    if (key.endsWith('/driver.ts')) expect(mapped.has('tenon/' + key), out + ': unverified ' + key)
  expect(
    files['assets/main/index.js'] && files[target === 'web' ? 'index.html' : 'game.js'],
    out + ': missing main package',
  )
  return { sources, engineStrings }
}
export function record(out, plan, config) {
  const platform = json(config).platform
  const logs = 'temp/builder/log'
  const log = fs
    .readdirSync(logs)
    .filter((x) => x.startsWith(platform))
    .sort()
    .at(-1)
  const lines = read(logs + '/' + log).split(/[\r\n]+/)
  const actual = JSON.parse(lines[lines.findIndex((x) => x.includes('Start build task, options:')) + 1])
  expect(
    actual.platform === platform &&
      actual.sourceMaps &&
      actual.outputName === plan.target &&
      lines.some((x) => x.includes('Build with Cocos Creator 3.8.8')) &&
      lines.some((x) => x.includes('Finished in')),
    'Unverified Creator task. Check ' + log,
  )
  const files = inventory(out)
  const bridge = lines.find((line) => line.includes('[RB] active core '))?.match(/sha256=([a-f0-9]{64})/)?.[1]
  const evidence = trace(out, plan, files, bridge, platform)
  const result = {
    out: canonical(out),
    time: new Date().toISOString(),
    game: head(),
    bridge,
    config: canonical(config),
    configHash: digest(config),
    plan,
    assets: inventory('assets'),
    files,
    ...evidence,
  }
  write(report(plan.target), JSON.stringify(result, null, 2))
}
export function checkOutput(out, plan, quiet = false) {
  const file = report(plan.target)
  expect(stat(file), out + ': unverified build. Run tools/build.mjs in an isolated checkout')
  const built = json(file)
  expect(
    built.out === canonical(out) &&
      JSON.stringify(built.plan) === JSON.stringify(plan) &&
      built.game === head() &&
      built.configHash === digest(built.config),
    file + ': stale input, commit or path. Rebuild',
  )
  compare(built.assets, inventory('assets'), 'assets')
  const files = inventory(out)
  compare(built.files, files, out)
  trace(out, plan, files, built.bridge, json(built.config).platform)
  if (!quiet)
    console.log(
      'Verified',
      Object.keys(files).length,
      'entries. Engine host strings:',
      built.engineStrings.join(', ') || 'none',
    )
  return built
}
