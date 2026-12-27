import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'

function scene() {
  const attached = new Set(),
    destroyed = [],
    released = []
  const parent = {
    addChild(node) {
      node.parent = this
      attached.add(node)
      this.onAdd?.(node)
    },
  }
  const cc = {
    instantiate(id) {
      return {
        id,
        isValid: true,
        removeFromParent() {
          attached.delete(this)
          this.parent = undefined
        },
        destroy() {
          this.isValid = false
          destroyed.push(id)
        },
      }
    },
  }
  const pages = runtime('web', { cc })('pages').createPages(parent)
  const bind = (node) => () => released.push(node.id)
  return { pages, parent, attached, destroyed, released, bind }
}

test('pages | switching inside cleanup or disposing cancels the older mount', () => {
  const { pages, attached, destroyed, released, bind } = scene()
  let b
  pages.mount('a', () => () => {
    b = pages.mount('b', bind)
  })
  assert.throws(() => pages.mount('c', bind), /superseded/)
  assert.deepEqual([...attached], [b])
  pages.mount('d', () => pages.dispose, true)
  assert.throws(() => pages.mount('e', bind), /disposed/)
  assert.deepEqual(destroyed, ['a', 'b', 'd'])
  assert.deepEqual(released, ['b'])
  assert.equal(attached.size, 0)
})

test('pages | a nested bind keeps its cleanup even when it reuses the same node', () => {
  const { pages, attached, released, destroyed } = scene()
  let nested
  pages.mount(
    'a',
    () => {
      nested = pages.mount(
        'a',
        (node, reused) => {
          assert(reused)
          return () => released.push('new')
        },
        true,
      )
      return () => released.push('old')
    },
    true,
  )
  assert.deepEqual(released, ['old'])
  assert.deepEqual([...attached], [nested])
  pages.dispose()
  assert.deepEqual(released, ['old', 'new'])
  assert.deepEqual(destroyed, ['a'])
})

test('pages | redirects during attachment or a throwing bind leave the new page intact', () => {
  const { pages, parent, attached, destroyed, released, bind } = scene()
  let current
  parent.onAdd = (node) => {
    if (node.id === 'a') current = pages.mount('b', bind)
  }
  pages.mount('a', () => assert.fail('old page should not bind'))
  assert.deepEqual([...attached], [current])
  assert.throws(
    () =>
      pages.mount('c', () => {
        current = pages.mount('d', bind)
        throw Error('old bind failed')
      }),
    /old bind failed/,
  )
  assert.deepEqual([...attached], [current])
  pages.dispose()
  assert.deepEqual(destroyed, ['a', 'b', 'c', 'd'])
  assert.deepEqual(released, ['b', 'd'])
})

test('pages | failed unbind during same-page reuse detaches the previous node', () => {
  const { pages, attached, destroyed, bind } = scene()
  pages.mount(
    'a',
    () => () => {
      throw Error('failed unbind')
    },
    true,
  )
  assert.throws(() => pages.mount('a', bind, true), /failed unbind/)
  assert.equal(attached.size, 0)
  const b = pages.mount('b', bind, true)
  assert.deepEqual([...attached], [b])
  pages.dispose()
  assert.deepEqual(destroyed.sort(), ['a', 'b'])
})

test('pages | disposal attempts every cached node even when the first eviction throws', () => {
  const { pages, destroyed, bind } = scene()
  const first = pages.mount('a', bind, true)
  pages.mount('b', bind, true)
  first.destroy = () => {
    throw Error('evict failed')
  }
  assert.throws(() => pages.dispose(), /evict failed/)
  assert.deepEqual(destroyed, ['b'])
  pages.dispose()
})

test('pages | a failed detach discards the cached page before another mount', () => {
  const { pages, attached, bind } = scene()
  const first = pages.mount('a', bind, true)
  first.removeFromParent = () => {
    throw Error('detach failed')
  }
  first.destroy = () => {
    attached.delete(first)
    first.isValid = false
  }
  assert.throws(() => pages.mount('b', bind), /detach failed/)
  assert(!first.isValid)
  const next = pages.mount('a', bind, true)
  assert.notEqual(next, first)
  assert.deepEqual([...attached], [next])
  pages.dispose()
})

test('pool | disposal from inside the factory destroys the unclaimed object once', () => {
  const destroyed = []
  const pool = runtime()('pool').createPool({
    capacity: 1,
    create() {
      pool.dispose()
      return { id: 1 }
    },
    reset() {},
    destroy: (item) => destroyed.push(item.id),
  })
  assert.throws(pool.borrow, /disposed/)
  pool.dispose()
  assert.deepEqual(destroyed, [1])
})

test('ui | queued popup snapshots a reusable configuration including its loader and key', async () => {
  const ui = runtime()('ui').createUI()
  const calls = []
  const load = async () => ({
    show(layer, mask) {
      calls.push([layer, mask])
      return () => {}
    },
    dispose() {},
  })
  await ui.open({ key: 'a', queue: true, load })
  const popup = { key: 'b', queue: true, layer: 'top', mask: false, load }
  const b = ui.open(popup)
  Object.assign(popup, { key: 'c', layer: 'base', mask: true, load: assert.fail })
  const c = ui.open({ key: 'c', queue: true, load })
  ui.close('a')
  assert.equal(await b, true)
  ui.close('b')
  assert.equal(await c, true)
  ui.dispose()
  assert.deepEqual(calls, [
    ['popup', true],
    ['top', false],
    ['popup', true],
  ])
  assert.equal(ui.count, 0)
})

test('ui | a queue of synchronous loader failures still reaches the next panel', async () => {
  const ui = runtime()('ui').createUI()
  const load = async () => ({ show: () => () => {}, dispose() {} })
  await ui.open({ key: 'first', queue: true, load })
  const failed = Array.from({ length: 5000 }, (_, i) =>
    ui.open({
      key: String(i),
      queue: true,
      load() {
        throw Error('missing')
      },
    }),
  )
  const done = Promise.allSettled(failed)
  const next = ui.open({ key: 'last', queue: true, load })
  ui.close('first')
  assert((await done).every((v) => v.status === 'rejected' && v.reason.message === 'missing'))
  assert(await next)
  ui.dispose()
})

function maskedPanel() {
  const destroyed = []
  const listeners = new Map()
  class Node {
    static EventType = { SIZE_CHANGED: 'size', ANCHOR_CHANGED: 'anchor' }
    constructor(name) {
      this.name = name
      this.isValid = true
    }
    addComponent() {
      return {
        setContentSize: (size) => (this.size = { ...size }),
        setAnchorPoint: (anchor) => (this.anchor = { ...anchor }),
      }
    }
    destroy() {
      this.isValid = false
      destroyed.push(this.name)
    }
  }
  const cc = { Node, Component: class {}, _decorator: { ccclass: () => (type) => type } }
  const { createUI, TenonView } = runtime('web', { cc })('ui')
  const ui = createUI(),
    view = new TenonView()
  view.node = new Node('panel')
  const size = { contentSize: { width: 320, height: 640 }, anchorPoint: { x: 0.5, y: 0.5 } }
  const popup = {
    isValid: true,
    getComponent: () => size,
    on: (event, fn) => listeners.set(event, fn),
    off: (event, fn) => {
      assert.equal(listeners.get(event), fn)
      listeners.delete(event)
    },
    addChild(node) {
      if (node !== view.node) this.mask = node
      else if (this.fail) throw Error('attach failed')
    },
  }
  const open = () => ui.open({ key: 'a', queue: true, load: async () => view.panel({ popup }) })
  return { ui, open, popup, size, listeners, destroyed }
}

test('ui | the input mask tracks parent size and anchor until close', async () => {
  const { ui, open, popup, size, listeners, destroyed } = maskedPanel()
  assert(await open())
  assert.deepEqual(popup.mask.size, size.contentSize)
  assert.deepEqual(popup.mask.anchor, size.anchorPoint)
  size.contentSize = { width: 640, height: 320 }
  const stale = listeners.get('size')
  stale()
  assert.deepEqual(popup.mask.size, size.contentSize)
  size.anchorPoint = { x: 0, y: 1 }
  listeners.get('anchor')()
  assert.deepEqual(popup.mask.anchor, size.anchorPoint)
  ui.close('a')
  size.contentSize.width = 800
  stale()
  assert.equal(popup.mask.size.width, 640)
  assert.equal(listeners.size, 0)
  assert.deepEqual(destroyed, ['Tenon input mask', 'panel'])
  ui.dispose()
})

test('ui | failed panel attachment rolls back the input mask and unblocks the queue', async () => {
  const { ui, open, popup, listeners, destroyed } = maskedPanel()
  popup.fail = true
  const failed = open()
  const next = ui.open({ key: 'b', queue: true, load: async () => ({ show: () => () => {}, dispose() {} }) })
  await assert.rejects(failed, /attach failed/)
  assert(await next)
  ui.dispose()
  assert.equal(listeners.size, 0)
  assert.deepEqual(destroyed, ['Tenon input mask', 'panel'])
})

test('audio | release attempts both stops even if unsubscribe and music stop fail', () => {
  const calls = []
  const channel = (name) => ({
    volume: 1,
    play() {},
    stop() {
      calls.push(name)
      if (name === 'music') throw Error('stop failed')
    },
  })
  const wx = {
    onShow() {},
    onHide() {},
    offShow() {
      calls.push('offShow')
      throw Error('off failed')
    },
    offHide() {
      calls.push('offHide')
    },
  }
  const audio = runtime('wechat', { wx })('audio').createAudio(channel('music'), channel('effects'))
  audio.playMusic({})
  audio.playEffect({})
  assert.throws(() => audio.dispose(), /off failed/)
  audio.dispose()
  assert.deepEqual(calls.slice(0, 2).sort(), ['offHide', 'offShow'])
  assert.deepEqual(calls.slice(2), ['music', 'effects'])
})

test('asset | release all leases once when decRef fails', async () => {
  const calls = []
  const assets = runtime()('asset').createAssets(async (_, path) => ({
    addRef() {},
    decRef() {
      calls.push(path)
      if (path === 'a') throw Error('release failed')
    },
  }))
  const leases = await Promise.all(['a', 'b', 'c'].map((path) => assets.acquire(path, Object)))
  assert.throws(() => assets.dispose(), /release failed/)
  assert.deepEqual(calls, ['a', 'b', 'c'])
  assets.dispose()
  leases.forEach((lease) => lease.release())
  assert.deepEqual(calls, ['a', 'b', 'c'])
})

test('asset | synchronous reentry shares bundle across owners and load within one owner', async () => {
  let bundles = 0,
    loads = 0,
    refs = 0,
    repeated,
    other
  const asset = { addRef: () => refs++, decRef: () => refs-- }
  const bundle = {
    load(path, type, done) {
      loads++
      done(null, asset)
    },
  }
  const cc = {
    assetManager: {
      getBundle: () => null,
      loadBundle(name, done) {
        if (++bundles === 1) {
          repeated = a.acquire('one', Object, name)
          other = b.acquire('two', Object, name)
        }
        done(null, bundle)
      },
    },
  }
  const { createAssets } = runtime('web', { cc })('asset')
  const a = createAssets(),
    b = createAssets()
  const first = a.acquire('one', Object, 'shared')
  await Promise.all([first, repeated, other])
  assert.deepEqual([bundles, loads, refs], [1, 2, 3])
  a.dispose()
  assert.equal(refs, 1)
  b.dispose()
  assert.equal(refs, 0)
})

test('asset | a synchronous loader failure reaches every waiter and allows retry', async () => {
  let calls = 0,
    nested
  const owner = runtime()('asset').createAssets(() => {
    if (++calls === 1) {
      nested = owner.acquire('one', Object)
      throw Error('load failed')
    }
    return Promise.resolve({ addRef() {}, decRef() {} })
  })
  const first = owner.acquire('one', Object)
  await Promise.all([first, nested].map((p) => assert.rejects(p, /load failed/)))
  await owner.acquire('one', Object)
  assert.equal(calls, 2)
  owner.dispose()
})
