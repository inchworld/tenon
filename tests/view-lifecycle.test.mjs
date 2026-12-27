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

test('ui | failed panel attachment rolls back the input mask and unblocks the queue', async () => {
  const destroyed = []
  class Node {
    constructor(name) {
      this.name = name
      this.isValid = true
    }
    addComponent() {
      return { setContentSize() {} }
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
  const popup = {
    isValid: true,
    getComponent: () => ({ contentSize: {} }),
    addChild(node) {
      if (node === view.node) throw Error('attach failed')
    },
  }
  const failed = ui.open({ key: 'a', queue: true, load: async () => view.panel({ popup }) })
  const next = ui.open({ key: 'b', queue: true, load: async () => ({ show: () => () => {}, dispose() {} }) })
  await assert.rejects(failed, /attach failed/)
  assert(await next)
  ui.dispose()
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
