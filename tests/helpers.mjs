import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { pkg, json, write } from '../tools/files.mjs'
export const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tenon-'))
export const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'core.safecrlf=false', ...args], { cwd, encoding: 'utf8' }).trim()
export function npm(cwd, ...args) {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: 'pipe',
    env: {
      ...process.env,
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_prefer_offline: 'true',
    },
  }).trim()
}
export function commit(repo, label) {
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', label)
  return git(repo, 'rev-parse', 'HEAD')
}
export function snapshots(root, { blind = false } = {}) {
  const repo = root + '/source'
  fs.mkdirSync(repo)
  for (const name of [
    'adapters',
    'modules',
    'modules.meta',
    'tools',
    'testing',
    'docs',
    'examples',
    'tests/README.md',
    'CHANGELOG.md',
    'package.json',
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'LICENSE',
    '.gitattributes',
  ])
    fs.cpSync(pkg + '/' + name, repo + '/' + name, {
      recursive: true,
      filter: (file) =>
        !blind || name !== 'examples' || !/^(reward|migrate|leaderboard)\.ts$/.test(path.basename(file)),
    })
  if (blind) {
    // Omit the solutions before the first commit so they never enter the local Git history.
    // Keep discovery usable in this reduced package by pointing at included examples.
    for (const file of ['modules/ads/index.ts', 'modules/rank/index.ts', 'docs/catalog.md']) {
      const path = repo + '/' + file
      write(
        path,
        fs
          .readFileSync(path, 'utf8')
          .replaceAll('reward.ts', 'start.ts')
          .replaceAll('leaderboard.ts', 'release.ts'),
      )
    }
    const readme = fs.readFileSync(repo + '/README.md', 'utf8')
    write(
      repo + '/README.md',
      readme.replace(/(?: · |、)\[[^\]]+\]\(examples\/(reward|migrate|leaderboard)\.ts\)/g, ''),
    )
    write(repo + '/tests/README.md', '请在游戏工程中运行对应平台的同步、检查、类型检查和行为测试。\n')
  }
  git(repo, 'init', '-q')
  git(repo, 'config', 'core.safecrlf', 'false')
  git(repo, 'add', '-A')
  git(repo, 'update-index', '--chmod=+x', 'tools/tenon.mjs')
  const first = commit(repo, 'first')
  git(repo, 'tag', 'v1.0.0')
  fs.appendFileSync(repo + '/modules/core/index.ts', '\nexport const revision = 2\n')
  const second = commit(repo, 'second')
  console.log('Git snapshots', first, second)
  return { repo, first, second, url: 'git+' + pathToFileURL(repo).href + '#' }
}
export function game(dir, spec, entry) {
  fs.mkdirSync(dir + '/assets', { recursive: true })
  write(
    dir + '/package.json',
    JSON.stringify(
      {
        name: 'anonymous',
        uuid: '5377feac-ee1d-4323-aa76-53841338e3ae',
        creator: { version: '3.8.8' },
        scripts: { tenon: 'tenon' },
        dependencies: { '@inchworld/tenon': spec },
      },
      null,
      2,
    ),
  )
  write(dir + '/assets/tenon-api.ts', entry)
  write(dir + '/.gitattributes', '* text=auto eol=lf\n*.wav binary\n')
  write(
    dir + '/.gitignore',
    '/assets/tenon/\n/assets/tenon.meta\n/node_modules/\n/.tenon/\n/build/\n/releases/\n/temp/\n/library/\n/profiles/\n',
  )
  const readme = fs.readFileSync(pkg + '/README.md', 'utf8')
  write(
    dir + '/AGENTS.md',
    'Keep existing game rules.\n' +
      (readme.match(/## Tenon\r?\n- [\s\S]*?(?=\r?\n\x60\x60\x60)/)?.[0] ?? '## Tenon'),
  )
  write(dir + '/CLAUDE.md', '@AGENTS.md\n')
  npm(dir, 'install')
  console.log(
    'Resolved',
    json(dir + '/package-lock.json').packages['node_modules/@inchworld/tenon'].resolved.split('#')[1],
  )
}
export const api = {
  core: 'createScope, createEvents, realClock',
  storage: 'createStorage, rawStore',
  performance: 'FrameRate, frameRateModes, applyFrameRate, type FrameRateMode',
  metrics: 'frameStats',
  quality: 'createQuality, type QualityTier, type QualityBudget',
  timing: 'createTimings, createStartup',
  scheduler: 'createScheduler',
  'virtual-list': 'createVirtualList',
  diagnostics: 'createDiagnostics',
  warmup: 'warmup, type WarmupTask, type WarmupResult',
  'prefab-pool': 'createPrefabPool',
  experiments: 'createConfigSource, createExperiment, experimentGroup, type ConfigVersion',
  environment: 'isPreview, previewBuild',
  preview: 'previewAd',
  pages: 'createPages, requireNode',
  asset: 'createAssets, preload',
  audio: 'createAudio, type Volumes',
  ads: 'createAds, type AdMode, type AdsConfig, type RewardedAds, type RewardedResult, type AdDiagnostic',
  lifecycle: 'onForeground, onGameVisibility',
  platform: 'platform',
  ui: 'createUI, TenonView',
  config: 'loadConfig',
  pool: 'createPool',
  share: 'share, shareMenu',
  analytics: 'reportEvent, createAnalytics',
  device: 'deviceInfo, onWindowResize, vibrate, createHaptics',
  viewport: 'bindViewport, edgeOffset, safeViewport, fitSurface, type Design, fitBackdrop, pageMargins',
  sidebar: 'hasSidebar, openSidebar, fromSidebar',
  launch: 'launchOptions, currentEntry, onEntry',
  update: 'onUpdate, applyUpdate',
  login: 'login',
  cloud: 'createCloudSave, type CloudConfig, type DatabaseConfig',
  save: 'createGameSave, type GameSaveOptions',
  rank: 'createFriendRank, maxRankScore',
  recording: 'recordGame',
  interstitial: 'createInterstitial',
  banner: 'createBanner',
}
export const entry = (ids = Object.keys(api)) =>
  ids.map((id) => 'export { ' + api[id] + " } from './tenon/" + id + "/index'\n").join('')
