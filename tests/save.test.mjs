import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { clock, deferred, memory, runtime } from './runtime.mjs'

const defaults = { level: 1, hints: 0, sound: true }
const config = { env: 'demo', collection: 'saves' }
const base = { gameId: 'puzzle', defaults }
const use = runtime()('save')
const name = JSON.stringify(['puzzle', 'A', 'progress'])
function document(level, revision = 1, version = 1) {
  return {
    _id: 'one',
    slot: name,
    revision,
    payload: JSON.stringify({ version, data: { ...defaults, level } }),
  }
}

// Two real adapters, private collections scoped by an emulated platform identity.
function device(target, world = [], owner = 'A', store = memory()) {
  const wechat = target === 'wechat',
    timer = clock(),
    errors = [],
    calls = []
  const hooks = {},
    show = new Set(),
    hide = new Set()
  const signal = (set) => set.forEach((fn) => fn())
  function table(collection) {
    assert.equal(collection, 'saves')
    const select = (filter) => {
      if (wechat) assert.equal(filter._openid, '{openid}')
      else assert(!('_openid' in filter))
      return world.filter(
        (r) => r.owner === owner && Object.entries(filter).every(([k, v]) => k === '_openid' || r[k] === v),
      )
    }
    function unpack(arg) {
      const row = wechat ? arg.data : arg
      assert.deepEqual(Object.keys(row).sort(), ['payload', 'revision', 'slot'])
      return row
    }
    return {
      where(filter) {
        return {
          limit(n) {
            assert.equal(n, 2)
            return {
              async get() {
                calls.push('get')
                await hooks.read?.()
                return { data: structuredClone(select(filter).slice(0, n)) }
              },
            }
          },
          async update(arg) {
            calls.push('update')
            assert(filter._id && filter.revision >= 1)
            const row = unpack(arg)
            assert.equal(row.revision, filter.revision + 1)
            await hooks.write?.()
            const rows = select(filter)
            rows.forEach((r) => Object.assign(r, row))
            await hooks.after?.()
            const updated = rows.length
            return wechat ? { stats: { updated } } : { updated }
          },
        }
      },
      async add(arg) {
        calls.push('add')
        await hooks.write?.()
        const id = 'record' + world.length
        world.push({ ...unpack(arg), owner, _id: id })
        await hooks.after?.()
        return wechat ? { _id: id } : { id }
      },
    }
  }
  const host = {
    onShow: (fn) => show.add(fn),
    offShow: (fn) => show.delete(fn),
    onHide: (fn) => hide.add(fn),
    offHide: (fn) => hide.delete(fn),
    getStorageSync: store.get,
    setStorageSync: store.set,
    removeStorageSync: store.remove,
    cloud: {
      init(opts) {
        assert.deepEqual(opts, { env: 'demo' })
        calls.push('init')
      },
      database(opts) {
        assert.deepEqual(opts, { env: 'demo' })
        return { collection: table }
      },
    },
    createCloud(opts) {
      assert.deepEqual(opts, { envID: 'demo' })
      calls.push('init')
      return {
        async database() {
          return { collection: table }
        },
      }
    },
  }
  const load = runtime(target, wechat ? { wx: host } : { tt: host })
  const open = (overrides = {}) =>
    load('save').createGameSave({
      ...base,
      profile: owner,
      clock: timer,
      cloud: config,
      onError: (e) => errors.push(e),
      ...overrides,
    })
  return {
    store,
    timer,
    errors,
    calls,
    hooks,
    host,
    open,
    load,
    show: () => signal(show),
    hide: () => signal(hide),
    listeners: () => show.size + hide.size,
  }
}

test('simple save | JSON isolation, coalescing, explicit flush and disposal', async () => {
  const store = memory(),
    timer = clock()
  const open = (extra = {}) => use.createGameSave({ ...base, store, clock: timer, ...extra })
  const save = open()
  assert.throws(() => save.update({ level: 2 }), /Load/)
  assert.deepEqual(await save.load(), defaults)
  assert(!store.map.size)
  save.data.level = 99
  assert.equal(save.data.level, 1)
  assert.throws(() => save.update({ level: null }), /Invalid/)
  for (let level = 2; level < 100; level++) save.update({ level })
  assert.equal(timer.tasks.size, 1)
  assert.equal(store.map.size, 0)
  timer.run()
  assert.equal(store.map.size, 1)
  assert(!save.dirty)
  assert(!save.pending)
  assert(!(await save.sync()))
  save.update({ sound: false })
  save.dispose()
  save.dispose()
  assert.throws(() => save.update({ sound: true }), /disposed/)
  assert.equal(timer.tasks.size, 0)
  assert.deepEqual(await open().load(), { ...defaults, level: 99, sound: false })
  assert.deepEqual(await open({ profile: 'other' }).load(), defaults)
  assert.deepEqual(await open({ name: 'other' }).load(), defaults)
  const immediate = open({ autosaveMs: 0 })
  await immediate.load()
  immediate.update({ level: 120 })
  assert(!immediate.dirty)
  assert.equal((await open().load()).level, 120)
})

test('simple save | quota retry, backup recovery and version checks', async () => {
  const db = memory(),
    timer = clock(),
    errors = []
  let blocked = true
  const store = {
    ...db,
    set(k, v) {
      if (blocked) throw Error('quota')
      db.set(k, v)
    },
  }
  const open = (extra = {}) =>
    use.createGameSave({ ...base, store, clock: timer, onError: (e) => errors.push(e), ...extra })
  const save = open()
  await save.load()
  save.update({ level: 2 })
  timer.run()
  assert.match(errors[0].message, /quota/)
  assert(save.dirty)
  blocked = false
  timer.run()
  assert(!save.dirty)
  const first = Array.from(db.map.keys())[0]
  save.update({ level: 3 })
  save.dispose()
  db.set(first, '?')
  assert.equal((await open().load()).level, 2)
  await assert.rejects(open({ version: 2 }).load(), /migration/)
  const v2 = open({ version: 2, migrate: { 1: (v) => ({ ...v, level: v.level + 10 }) } })
  assert.equal((await v2.load()).level, 12)
  await assert.rejects(open().load(), /future/)
})

test('simple save | server mode accepts reordered JSON without mistaking it for concurrent edits', async () => {
  let saved = { revision: 0 }
  const host = {
    cloud: {
      init() {},
      callFunction({ data, success }) {
        if (data.op === 'write') {
          const { level, hints, sound } = data.value.data
          saved = { revision: 1, value: { version: 1, data: { hints, sound, level } } }
        }
        success({ result: saved })
      },
    },
  }
  const save = runtime('wechat', { wx: host })('save').createGameSave({
    ...base,
    store: memory(),
    cloud: { mode: 'server', env: 'live', service: 'game' },
  })
  await save.load()
  save.update({ level: 7 })
  await save.sync()
  await save.sync()
  assert(!save.pending)
  assert.equal(save.data.level, 7)
  save.dispose()
})

test('simple save | Web uses local progress even with database config', async () => {
  const save = use.createGameSave({ ...base, store: memory(), cloud: config })
  await save.load()
  save.update({ level: 2 })
  assert.equal(await save.sync(), false)
  assert(!save.pending)
  await assert.rejects(
    runtime()('cloud').createCloudSave(config, Number.isSafeInteger).read('k'),
    /unsupported/,
  )
})
for (const target of ['wechat', 'douyin']) {
  test(
    target + ' | local startup does not wait for remote I/O, refresh notifies with a detached value',
    async () => {
      const world = [{ ...document(2), owner: 'A' }],
        d = device(target, world)
      const seed = d.open()
      await seed.load()
      seed.dispose()
      Object.assign(world[0], document(7, 2))
      const gate = deferred()
      d.hooks.read = () => gate.promise
      const events = []
      const save = d.open({
        onRestore: (v) => {
          events.push(v.level)
          v.level = 100
        },
      })
      const data = await Promise.race([save.load(), tick().then(() => null)])
      gate.resolve()
      assert.equal(data?.level, 2)
      await save.sync()
      assert.deepEqual(events, [7])
      assert.equal(save.data.level, 7)
      assert.equal((await d.open({ profile: 'guest' }).load()).level, 1)
      save.dispose()
    },
  )

  test(target + ' | concurrent first creates are detected, never pick an arbitrary document', async () => {
    const world = [],
      d = device(target, world)
    d.hooks.write = () => world.push({ ...document(8), owner: 'A' })
    const save = d.open()
    await save.load()
    save.update({ level: 2 })
    await assert.rejects(save.sync(), /Duplicate/)
    assert(save.pending)
    assert.equal(save.data.level, 2)
    await assert.rejects(save.sync(), /Duplicate/)
    assert.equal(world.length, 2)
    save.dispose()
  })

  test(
    target + ' | unavailable SDK retains local changes and never reports a successful upload',
    async () => {
      const d = device(target)
      delete d.host.cloud
      delete d.host.createCloud
      const save = d.open()
      await save.load()
      save.update({ level: 3 })
      await assert.rejects(save.sync(), /unsupported/)
      assert(!save.dirty && save.pending)
      save.dispose()
      const next = d.open()
      assert.equal((await next.load()).level, 3)
      next.dispose()
    },
  )
  test(target + ' | direct add, conditional update, restart, owner and slot isolation', async () => {
    const world = []
    const a = device(target, world)
    const save = a.open()
    await save.load()
    assert(!world.length)
    save.update({ level: 2 })
    await save.sync()
    assert.equal(world.length, 1)
    assert.equal(world[0].revision, 1)
    save.update({ level: 3 })
    await save.sync()
    assert.equal(world[0].revision, 2)
    assert(!save.pending)
    assert.equal(a.calls.filter((x) => x === 'init').length, 1)
    save.dispose()
    const second = device(target, world).open()
    assert.equal((await second.load()).level, 3)
    assert.equal((await a.open({ name: 'other' }).load()).level, 1)
    const b = device(target, world, 'B', a.store).open()
    assert.equal((await b.load()).level, 1)
    b.update({ level: 6 })
    await b.sync()
    assert.equal(world.length, 2)
    await second.sync()
    assert.equal(second.data.level, 3)
    second.dispose()
    b.dispose()
  })

  test(target + ' | offline restart and timed retries, background saves and unsubscription', async () => {
    const world = []
    const d = device(target, world)
    d.hooks.read = () => {
      throw Error('offline')
    }
    const save = d.open()
    assert.deepEqual(await save.load(), defaults)
    assert.match(save.error.message, /offline/)
    save.update({ level: 5 })
    d.hide()
    assert(!save.dirty)
    assert(save.pending)
    await tick()
    save.dispose()
    assert(!d.listeners() && !d.timer.tasks.size)
    const again = d.open()
    assert.equal((await again.load()).level, 5)
    await tick()
    assert(again.pending)
    delete d.hooks.read
    d.timer.run()
    await tick()
    assert(!again.pending)
    assert.equal(world[0].revision, 1)
    again.update({ level: 6 })
    d.timer.run()
    await tick()
    assert.equal(world[0].revision, 2)
    d.hide()
    Object.assign(world[0], document(7, 3))
    d.show()
    await tick()
    assert.equal(again.data.level, 7)
    again.dispose()
    assert(!d.listeners() && !d.timer.tasks.size)
  })

  test(target + ' | ambiguous acknowledgements retry by reading before writing', async () => {
    const world = [],
      d = device(target, world),
      save = d.open()
    await save.load()
    d.hooks.after = () => {
      throw Error('lost reply')
    }
    for (const level of [2, 3]) {
      save.update({ level })
      await assert.rejects(save.sync(), /lost reply/)
      assert(save.pending)
      await save.sync()
      assert(!save.pending)
      assert.equal(world.length, 1)
      assert.equal(world[0].revision, level - 1)
    }
    save.dispose()
  })

  test(target + ' | retain newer changes while uploading and suppress disposed callbacks', async () => {
    const world = [],
      d = device(target, world),
      save = d.open()
    await save.load()
    const gate = deferred()
    d.hooks.write = () => gate.promise
    save.update({ level: 2 })
    const first = save.sync()
    await tick()
    assert.equal(first, save.sync())
    save.update({ level: 3 })
    gate.resolve()
    await first
    assert.equal(save.data.level, 3)
    assert(save.pending)
    assert.equal(JSON.parse(world[0].payload).data.level, 2)
    await save.sync()
    assert.equal(JSON.parse(world[0].payload).data.level, 3)
    const reads = deferred()
    d.hooks.read = () => reads.promise
    const last = save.sync()
    save.update({ level: 4 })
    save.dispose()
    reads.resolve()
    await last
    assert(!d.timer.tasks.size)
    assert.equal(world[0].revision, 2)
    assert.equal((await d.open().load()).level, 4)
  })

  test(target + ' | competing device and conditional write races require explicit resolution', async () => {
    const world = [{ ...document(3), owner: 'A' }],
      d = device(target, world),
      save = d.open()
    await save.load()
    d.hooks.write = () => {
      Object.assign(world[0], document(9, 2))
    }
    save.update({ level: 4 })
    await assert.rejects(save.sync(), /conflict/)
    delete d.hooks.write
    await assert.rejects(save.sync(), /conflict/)
    assert.equal(save.conflict.level, 9)
    assert.equal(save.data.level, 4)
    await save.resolve('cloud')
    assert.equal(save.data.level, 9)
    save.update({ level: 10 })
    Object.assign(world[0], document(11, 3))
    await assert.rejects(save.sync(), /conflict/)
    await save.resolve('local')
    assert.equal(JSON.parse(world[0].payload).data.level, 10)
    assert.equal(world[0].revision, 4)
    save.dispose()
  })

  test(target + ' | malformed, future and duplicate cloud documents block uploads', async () => {
    for (const records of [
      [document(5, 1, 4)],
      [document('bad')],
      [document(2), document(3)],
      [{ ...document(5), payload: '?' }],
    ]) {
      const world = records.map((r) => ({ ...r, owner: 'A' })),
        d = device(target, world),
        save = d.open()
      await save.load()
      assert(save.error)
      save.update({ level: 2 })
      await assert.rejects(save.sync())
      assert(save.pending)
      assert(!d.calls.includes('update') && !d.calls.includes('add'))
      save.dispose()
    }
  })

  test(target + ' | migrate remote progress and upgrade local metadata only after confirmation', async () => {
    const world = [{ ...document(2), owner: 'A' }],
      d = device(target, world)
    const save = d.open({ version: 2, migrate: { 1: (data) => ({ ...data, level: data.level + 1 }) } })
    assert.equal((await save.load()).level, 3)
    assert.equal(world[0].revision, 2)
    assert.equal(JSON.parse(world[0].payload).version, 2)
    assert(!save.pending)
    save.dispose()
  })

  test(target + ' | shipped casual game example saves and restores through selected database', async () => {
    const world = []
    const start = () =>
      device(target, world)
        .load('examples/autosave')
        .openProgress('puzzle', 'A', { [target]: 'demo' })
    const v = await start()
    v.setSound(false)
    v.grantHints()
    await v.completeLevel()
    v.dispose()
    const recovered = await start()
    assert.deepEqual(recovered.save.data, { sound: false, hints: 3, level: 2 })
    recovered.dispose()
  })
}
