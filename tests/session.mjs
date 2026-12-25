import { temp, snapshots, entry, game, npm, git, commit } from './helpers.mjs'
import { write, pkg } from '../tools/files.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const root = temp()
const { url, first } = snapshots(root)
const dir = root + '/anonymous'
game(dir, url + first, entry(['core', 'ads']))
write(
  dir + '/assets/SettingsPage.ts',
  `
import { Component, _decorator, Label } from 'cc'
@_decorator.ccclass('SettingsPage')
export class SettingsPage extends Component {
  start() { this.getComponent(Label)!.string = 'Settings' }
}
`,
)
write(
  dir + '/assets/Game.ts',
  `
import { Component, _decorator, AudioSource, director, AudioClip } from 'cc'
import { createAds } from './tenon-api'

@_decorator.ccclass('Game')
export class Game extends Component {
  static current: Game
  private ads=createAds({})
  music!: AudioSource
  effects!: AudioSource
  onLoad() {
    Game.current=this
    director.addPersistRootNode(this.node)
    this.music=this.node.addComponent(AudioSource)
    this.effects=this.node.addComponent(AudioSource)
    this.music.volume=0.7
    this.effects.volume=0.35
  }
  play(clip:AudioClip) { this.music.clip=clip; this.music.loop=true; this.music.play() }
  click(clip:AudioClip) { this.effects.playOneShot(clip) }
  async bonus() { return this.ads.showRewarded('bonus') }
  onDestroy() { this.ads.dispose() }
}
`,
)
write(
  dir + '/tsconfig.json',
  JSON.stringify({
    compilerOptions: {
      target: 'ES2020',
      module: 'commonjs',
      strict: true,
      experimentalDecorators: true,
      types: ['@cocos/creator-types/engine'],
      skipLibCheck: true,
    },
    include: ['assets'],
  }),
)
npm(dir, 'install', '-D', '@cocos/creator-types@3.8.8', 'typescript@5.9.3')
npm(dir, 'pkg', 'set', 'scripts.test=tsc --noEmit')
npm(dir, 'run', 'tenon', '--', 'sync', 'web')
npm(dir, 'test')
git(dir, 'init', '-q')
commit(dir, 'existing game')
console.log(dir)
if (process.argv.includes('--replay')) {
  git(dir, 'apply', '--unidiff-zero', pkg + '/tests/session-result.patch')
  npm(dir, 'run', 'tenon', '--', 'sync', 'web')
  npm(dir, 'run', 'tenon', '--', 'check', 'web')
  npm(dir, 'test')
  execFileSync(process.execPath, [pkg + '/tests/session-check.mjs', dir], { stdio: 'inherit' })
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
