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
  const visible = {},
    host = {},
    calls = { safe: 0, host: 0, scale: 0, position: 0, timers: 0 }
  const hooks = {}
  let frames = 0
  const cc = {
    game: listeners,
    Game: { EVENT_SHOW: 'show' },
    sys: {
      getSafeAreaRect() {
        calls.safe++
      },
    },
    view: {
      ...listeners,
      getVisibleSize: () => ({ ...size, ...visible }),
      getFrameSize() {
        frames++
        const frame = { ...size }
        hooks.frame?.()
        return frame
      },
    },
  }
  const wx = {
    getWindowInfo: () => host,
    onWindowResize: (fn) => listeners.on('resize', fn),
    offWindowResize: () => listeners.off('resize'),
    getMenuButtonBoundingClientRect: () => {
      calls.host++
      hooks.measure?.()
      return { bottom: size.bottom }
    },
  }
  const root = {
    position: { z: 5 },
    setScale(x) {
      calls.scale++
      this.scale = x
      hooks.scale?.()
    },
    setPosition(x, y, z) {
      calls.position++
      this.position = { x, y, z }
      hooks.position?.()
    },
  }
  const { bindViewport } = runtime('wechat', {
    cc,
    wx,
    setTimeout(fn, ms) {
      calls.timers++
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
  return { size, visible, host, calls, hooks, events, timers, layouts, root, off, run, frames: () => frames }
}

test('viewport | repeated paired notifications share one immediate layout and one fresh measurement', () => {
  const s = screen()
  s.run(0)
  const resize = s.events.get('resize'),
    canvas = s.events.get('canvas-resize')
  for (let i = 0; i < 100; i++) {
    resize()
    canvas()
  }
  assert.deepEqual(s.calls, { safe: 3, host: 3, scale: 3, position: 3, timers: 2 })
  assert.equal(s.layouts.length, 3)
  s.run(0)
  assert.deepEqual(s.calls, { safe: 4, host: 4, scale: 4, position: 4, timers: 2 })
  assert.equal(s.layouts.length, 4)
  for (let i = 0; i < 100; i++) {
    canvas()
    resize()
    s.run(0)
  }
  assert.deepEqual(s.calls, { safe: 204, host: 204, scale: 204, position: 204, timers: 102 })
  assert.equal(s.layouts.length, 204)
  s.off()
})

test('viewport | unchanged dimensions still pick up safe areas, foreground and delayed capsules', () => {
  const s = screen()
  const resize = s.events.get('resize'),
    canvas = s.events.get('canvas-resize')
  s.host.safeArea = { left: 12, right: 320, top: 0, bottom: 640 }
  canvas()
  assert.equal(s.layouts.at(-1).left, 12)
  s.host.safeArea.left = 18
  resize()
  s.run(0)
  assert.equal(s.layouts.at(-1).left, 18)
  s.size.bottom = 40
  resize()
  assert.equal(s.layouts.at(-1).top, 44)
  s.size.bottom = 50
  s.events.get('show')()
  assert.equal(s.layouts.at(-1).top, 54)
  s.size.bottom = 56
  resize()
  assert.equal(s.layouts.at(-1).top, 60)
  s.size.bottom = 0
  canvas()
  s.run(0)
  assert(s.layouts.at(-1).pending)
  s.size.bottom = 70
  s.run(150)
  assert.equal(s.layouts.at(-1).top, 74)
  assert.equal(s.timers.size, 0)
  s.off()
})

test('viewport | changes to either size interrupt a burst and released callbacks do no work', () => {
  const s = screen()
  const resize = s.events.get('resize'),
    canvas = s.events.get('canvas-resize'),
    show = s.events.get('show')
  resize()
  const [stale] = s.timers.keys()
  s.visible.width = 300
  canvas()
  assert.equal(s.layouts.at(-1).width, 300)
  s.size.height = 320
  s.visible.height = 640
  resize()
  assert.equal(s.layouts.at(-1).top, 48)
  stale()
  canvas()
  const [retry] = s.timers.keys()
  assert.equal(s.calls.host, 4)
  const frames = s.frames()
  s.off()
  for (const fn of [retry, canvas, resize, show]) fn()
  assert.equal(s.frames(), frames)
  assert.equal(s.timers.size + s.events.size, 0)
})

test('viewport | a synchronous resize during layout is immediate even at the same size', () => {
  const s = screen()
  s.hooks.layout = () => {
    delete s.hooks.layout
    s.size.bottom = 80
    s.events.get('canvas-resize')()
  }
  s.events.get('resize')()
  assert.equal(s.layouts.at(-1).top, 84)
  s.run(0)
  assert.equal(s.timers.size, 0)
  s.off()
})

for (const stage of ['frame', 'measure', 'scale', 'position', 'layout']) {
  test('viewport | unchanged resize feedback from ' + stage + ' settles without recursive layout', () => {
    const s = screen()
    let signals = 0
    s.hooks[stage] = () => {
      if (++signals < 100) s.events.get('canvas-resize')()
    }
    s.size.width = 200
    s.events.get('resize')()
    assert.equal(s.layouts.at(-1).width, 200)
    s.run(0)
    assert.equal(s.timers.size, 0)
    assert.equal(s.layouts.length, 3)
    assert(signals <= 4)
    s.off()
  })
}

test('viewport | alternating layout feedback cannot perpetually renew the zero-delay check', () => {
  const s = screen()
  s.hooks.layout = () => {
    s.size.width = s.size.width === 320 ? 640 : 320
    s.events.get('canvas-resize')()
  }
  s.events.get('resize')()
  s.run(0)
  assert.equal(s.timers.size, 0)
  delete s.hooks.layout
  s.size.width = 480
  s.events.get('resize')()
  assert.equal(s.layouts.at(-1).width, 480)
  s.run(0)
  s.off()
})

for (const stage of ['frame', 'measure', 'before', 'scale', 'position', 'layout']) {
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
