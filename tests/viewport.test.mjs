import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtime } from './runtime.mjs'

function screen() {
  const events = new Map(),
    timers = new Map(),
    layouts = []
  const listeners = {
    on: (name, fn) => events.set(name, fn),
    off: (name) => events.delete(name),
  }
  const size = { width: 320, height: 640, bottom: 20 }
  const hooks = {}
  let frames = 0
  const cc = {
    game: listeners,
    Game: { EVENT_SHOW: 'show' },
    sys: { getSafeAreaRect: () => undefined },
    view: {
      ...listeners,
      getVisibleSize: () => ({ ...size }),
      getFrameSize() {
        frames++
        return { ...size }
      },
    },
  }
  const wx = {
    onWindowResize: (fn) => listeners.on('resize', fn),
    offWindowResize: () => listeners.off('resize'),
    getMenuButtonBoundingClientRect: () => {
      hooks.measure?.()
      return { bottom: size.bottom }
    },
  }
  const root = {
    position: { z: 5 },
    setScale(x) {
      this.scale = x
      hooks.scale?.()
    },
    setPosition(x, y, z) {
      this.position = { x, y, z }
      hooks.position?.()
    },
  }
  const { bindViewport } = runtime('wechat', {
    cc,
    wx,
    setTimeout(fn, ms) {
      timers.set(fn, ms)
      return fn
    },
    clearTimeout: (fn) => timers.delete(fn),
  })('viewport')
  const off = bindViewport(
    root,
    { width: 320, height: 640 },
    (surface) => {
      layouts.push(surface)
      hooks.layout?.()
    },
    () => hooks.before?.(),
  )
  function run(ms) {
    assert.deepEqual([...timers.values()], [ms])
    const [fn] = timers.keys()
    fn()
  }
  return { size, hooks, events, timers, layouts, root, off, run, frames: () => frames }
}

for (const stage of ['measure', 'before', 'scale', 'position', 'layout']) {
  test('viewport | a resize during ' + stage + ' owns the latest transform and only retry', () => {
    const s = screen()
    const [stale] = s.timers.keys()
    s.hooks[stage] = () => {
      delete s.hooks[stage]
      Object.assign(s.size, { width: 800, height: 400 })
      s.events.get('canvas-resize')()
    }
    s.size.width = 200
    s.events.get('resize')()
    stale()
    const latest = s.layouts.at(-1)
    assert.deepEqual([latest.width, latest.height], [800, 400])
    assert.equal(s.root.scale, latest.scale)
    assert.deepEqual(s.root.position, { x: latest.x, y: latest.y, z: 5 })
    assert.deepEqual(
      s.layouts.map((v) => v.width),
      stage === 'layout' ? [320, 200, 800] : [320, 800],
    )
    s.run(0)
    assert.equal(s.timers.size, 0)
    s.off()
    assert.equal(s.events.size, 0)
  })
}

test('viewport | initial layout stays immediate and corrects transient rotation and late capsule sizes', () => {
  const s = screen()
  assert.deepEqual(
    s.layouts.map((v) => v.top),
    [24],
  )
  s.run(0)
  assert.equal(s.timers.size, 0)
  s.size.width = 0
  s.events.get('show')()
  s.run(0)
  assert.equal(s.layouts.length, 2)
  Object.assign(s.size, { width: 640, height: 320, bottom: 0 })
  s.run(150)
  assert(s.layouts.at(-1).pending)
  s.size.bottom = 36
  s.run(500)
  assert.equal(s.layouts.at(-1).top, 40)
  assert(!s.layouts.at(-1).pending)
  assert.equal(s.timers.size, 0)
  assert.equal(s.frames(), 6)
  s.off()
})

test('viewport | disposing during a transform prevents subsequent writes or retries', () => {
  const s = screen()
  const initial = s.root.position
  s.hooks.scale = s.off
  s.size.width = 200
  s.events.get('resize')()
  assert.equal(s.root.position, initial)
  assert.equal(s.layouts.length, 1)
  assert.equal(s.events.size + s.timers.size, 0)
})

test('viewport | a resize inside a pending retry starts one new immediate pass', () => {
  const s = screen()
  s.size.bottom = 0
  s.hooks.layout = () => {
    delete s.hooks.layout
    s.size.bottom = 48
    s.events.get('resize')()
  }
  s.run(0)
  assert.deepEqual(
    s.layouts.map((v) => v.top),
    [24, 44, 52],
  )
  s.run(0)
  assert.equal(s.timers.size, 0)
  s.off()
})
