import assert from 'node:assert/strict'
import path from 'node:path'
import ts from 'typescript'
import { read } from '../tools/files.mjs'
import { memory } from './runtime.mjs'

// Execute the independently completed SettingsPage and Game with an engine double.
const dir = process.argv[2]
assert(dir, 'Pass the completed anonymous game directory')
const db = memory(),
  listeners = new Set()
const document = {
  hidden: false,
  addEventListener: (_, f) => listeners.add(f),
  removeEventListener: (_, f) => listeners.delete(f),
}
class AudioSource {
  plays = 0
  play() {
    this.plays++
  }
  pause() {}
  stop() {}
}
const cc = {
  AudioSource,
  Toggle: class {},
  Label: class {},
  Component: class {
    node = { addComponent: (Type) => new Type() }
    getComponent(Type) {
      return new Type()
    }
  },
  _decorator: { ccclass: () => (Type) => Type, property: () => () => {} },
  director: { addPersistRootNode() {} },
}
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file, exports)
  const { outputText } = ts.transpileModule(read(file + '.ts'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  })
  const require = (name) => (name === 'cc' ? cc : load(path.join(path.dirname(file), name)))
  Function(
    'exports',
    'require',
    'localStorage',
    'document',
    outputText,
  )(exports, require, { getItem: db.get, setItem: db.set, removeItem: db.remove }, document)
  return exports
}
const { Game } = load(path.resolve(dir, 'assets/Game'))
const { SettingsPage } = load(path.resolve(dir, 'assets/SettingsPage'))
const hide = (value) => {
  document.hidden = value
  listeners.forEach((f) => f())
}
function boot() {
  const game = new Game()
  game.onLoad()
  game.play({})
  return game
}
function page() {
  const page = new SettingsPage()
  page.muteToggle = new cc.Toggle()
  page.start()
  return page
}
const game = boot()
const first = page()
first.muteToggle.isChecked = true
first.onMuteToggleChanged(first.muteToggle)
assert.equal(game.music.volume, 0)
assert.equal(game.effects.volume, 0)
assert.equal(page().muteToggle.isChecked, true)
hide(true)
await game.bonus()
hide(false)
game.play({})
game.click({})
assert.equal(game.music.plays, 1)
assert.equal(game.effects.plays, 0)
game.onDestroy()
assert.equal(listeners.size, 0)
const second = boot()
assert.equal(second.music.plays, 0)
const settings = page()
assert.equal(settings.muteToggle.isChecked, true)
settings.toggleMute()
assert.equal(second.music.volume, 0.7)
assert.equal(second.effects.volume, 0.35)
assert.equal(second.music.plays, 1)
second.onDestroy()
assert.equal(listeners.size, 0)
console.log('SettingsPage passed: scene, ad, background, restart, 0.7/0.35 restored')
