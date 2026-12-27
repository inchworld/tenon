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

test('simple save | a store callback can update progress without a nested journal write', async () => {
  for (const autosaveMs of [250, 0]) {
    const db = memory(),
      timer = clock()
    let once = true
    const save = use.createGameSave({
      ...base,
      autosaveMs,
      clock: timer,
      store: {
        ...db,
        set(k, v) {
          db.set(k, v)
          if (!once) return
          once = false
          save.update({ level: 3 })
        },
      },
    })
    await save.load()
    save.update({ level: 2 })
    if (autosaveMs) {
      assert(save.flush())
      assert(save.dirty)
      timer.run()
    }
    assert(!save.dirty)
    assert.equal(save.data.level, 3)
    save.dispose()
    const next = use.createGameSave({ ...base, store: db, clock: timer })
    assert.equal((await next.load()).level, 3)
    next.dispose()
  }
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

test('simple save | resume a failed first write, back off persistent failures and keep later edits', async () => {
  const db = memory(),
    timer = clock(),
    delays = [],
    errors = []
  let blocked = true
  const save = use.createGameSave({
    ...base,
    store: {
      ...db,
      set(k, v) {
        if (blocked && !k.endsWith(':candidate')) throw Error('quota')
        db.set(k, v)
      },
    },
    clock: {
      after(ms, fn) {
        delays.push(ms)
        return timer.after(ms, fn)
      },
    },
    onError: (e) => errors.push(e.message),
  })
  await save.load()
  save.update({ level: 2 })
  for (let i = 0; i < 9; i++) timer.run()
  assert.deepEqual(delays, [250, 1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000])
  assert.deepEqual(errors, Array(9).fill('quota'))
  assert(save.dirty)
  save.update({ level: 3 })
  blocked = false
  timer.run()
  assert(!save.dirty)
  assert.equal(save.error, undefined)
  assert.equal(timer.tasks.size, 0)
  save.update({ sound: false })
  assert.equal(delays.at(-1), 250)
  save.dispose()
  const reopened = use.createGameSave({ ...base, store: db, clock: timer })
  assert.deepEqual(await reopened.load(), { ...defaults, level: 3, sound: false })
  reopened.dispose()
})

test('simple save | primitive changes skip repeated full JSON snapshots and preserve isolation', async () => {
  const store = memory(),
    timer = clock()
  let reads = 0,
    writes = 0
  const json = {
    parse(raw) {
      reads++
      return JSON.parse(raw)
    },
    stringify(value) {
      writes++
      return JSON.stringify(value)
    },
  }
  const initial = { n: 0, label: 'a', enabled: true, blob: { text: 'x'.repeat(32768) } }
  const save = runtime('web', { JSON: json })('save').createGameSave({
    gameId: 'test',
    defaults: initial,
    store,
    clock: timer,
  })
  const loaded = await save.load()
  initial.blob.text = loaded.blob.text = 'edited'
  reads = writes = 0
  for (let n = 1; n <= 100; n++) save.update({ n: save.get('n') + 1, label: 'b', enabled: false })
  assert.equal(save.get('n'), 100)
  assert.equal(save.get('label'), 'b')
  assert.equal(save.get('enabled'), false)
  assert.equal(reads + writes, 0)
  assert.equal(store.map.size, 0)
  assert.equal(timer.tasks.size, 1)
  assert.deepEqual(save.data, { n: 100, label: 'b', enabled: false, blob: { text: 'x'.repeat(32768) } })
  save.flush()
  save.update({ n: 100 })
  assert(!save.dirty)
  const blob = { text: 'valid' }
  save.update({ blob, extra: true })
  blob.text = 'outside'
  save.update({ n: -0, extra: undefined })
  assert.deepEqual(save.data, { n: 0, label: 'b', enabled: false, blob: { text: 'valid' } })
  for (const n of [NaN, Infinity, undefined, '1']) assert.throws(() => save.update({ n }), /Invalid/)
  let calls = 0
  save.update({
    get n() {
      calls++
      return 3
    },
  })
  assert.equal(calls, 1)
  save.dispose()
})

test('simple save | object and array edits leave unrelated JSON out of the update path', async () => {
  const store = memory(),
    timer = clock(),
    encoded = []
  const json = {
    parse: JSON.parse,
    stringify(value) {
      const raw = JSON.stringify(value)
      encoded.push(raw.length)
      return raw
    },
  }
  const defaults = { big: { text: 'x'.repeat(32768) }, pos: { x: 0 }, flags: [] }
  const open = () =>
    runtime('web', { JSON: json })('save').createGameSave({ gameId: 'test', defaults, store, clock: timer })
  const save = open()
  await save.load()
  encoded.length = 0
  for (let x = 1; x <= 100; x++) {
    const pos = { x }
    const flags = [true, { x }]
    save.update({ pos, flags })
    pos.x = flags[1].x = -1
  }
  assert(encoded.every((n) => n < 100))
  assert.equal(timer.tasks.size, 1)
  assert.equal(store.map.size, 0)
  const expected = { ...defaults, pos: { x: 100 }, flags: [true, { x: 100 }] }
  assert.deepEqual(save.data, expected)
  save.flush()
  save.update({ pos: { x: 100 }, flags: [true, { x: 100 }] })
  assert.equal(save.dirty, false)
  save.dispose()
  const reopened = open()
  assert.deepEqual(await reopened.load(), expected)
  reopened.dispose()
})

test('simple save | partial normalization preserves JSON semantics, root hooks and invalid updates', async () => {
  const defaults = { n: 1, list: [1] }
  const save = use.createGameSave({ gameId: 'test', defaults, store: memory(), clock: clock() })
  await save.load()
  let calls = 0
  save.update({
    get list() {
      calls++
      return [undefined, -0, Infinity, { toJSON: (key) => key }]
    },
    nested: { toJSON: (key) => key },
    optional: { x: 1 },
    ['__proto__']: { owned: true },
  })
  assert.equal(calls, 1)
  save.update({ optional: undefined, nested: () => 0, [Symbol()]: 1 })
  const expected = { n: 1, list: [null, 0, null, '3'], ['__proto__']: { owned: true } }
  assert.deepEqual(save.data, expected)
  const cycle = {}
  cycle.self = cycle
  assert.throws(() => save.update({ list: cycle }), TypeError)
  assert.throws(() => save.update({ n: undefined, list: [] }), /Invalid/)
  assert.deepEqual(save.data, expected)
  save.update({
    toJSON() {
      return { n: this.n + 1, list: this.list }
    },
  })
  assert.deepEqual(save.data, { n: 2, list: expected.list })
  save.dispose()
})

test('simple save | get reads only own fields and copies only the selected branch', async () => {
  const serialized = []
  const json = {
    parse: JSON.parse,
    stringify(value) {
      serialized.push(value)
      return JSON.stringify(value)
    },
  }
  const save = runtime('web', { JSON: json })('save').createGameSave({
    gameId: 'test',
    defaults: { items: [{ n: 1 }], empty: null, note: 'x'.repeat(32768) },
    store: memory(),
    clock: clock(),
  })
  assert.throws(() => save.get('items'), /Load/)
  await save.load()
  serialized.length = 0
  for (const key of ['optional', 'constructor', '__proto__', 'toString'])
    assert.equal(save.get(key), undefined)
  assert.equal(save.get('empty'), null)
  save.get('items')[0].n = 99
  assert.deepEqual(serialized, [[{ n: 1 }]])
  assert.deepEqual(save.get('items'), [{ n: 1 }])
  assert(!save.dirty)
  save.update({ optional: { nested: [2] }, ['__proto__']: 'own' })
  assert.equal(save.get('__proto__'), 'own')
  save.get('optional').nested.push(3)
  assert.deepEqual(save.get('optional'), { nested: [2] })
  save.update({ optional: undefined })
  assert.equal(save.get('optional'), undefined)
  save.dispose()
  assert.throws(() => save.get('items'), /disposed/)
})

test('simple save | custom validation never receives shared branches from previous edits', async () => {
  const save = use.createGameSave({
    gameId: 'test',
    defaults: { n: 1, nested: { n: 1 } },
    store: memory(),
    clock: clock(),
    valid(data) {
      if (data.n === 2) {
        data.nested.n = 2
        return false
      }
      return true
    },
  })
  await save.load()
  save.get('nested').n = 99
  assert.throws(() => save.update({ n: 2 }), /Invalid/)
  assert.equal(save.data.nested.n, 1)
  save.dispose()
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

test('simple save | the example combines a level and its collected hint bonuses in one update', async () => {
  const db = memory()
  const { openProgress } = runtime('web', {
    localStorage: { getItem: db.get, setItem: db.set, removeItem: db.remove },
  })('examples/autosave')
  const game = await openProgress('puzzle', 'A')
  const patches = []
  const update = game.save.update
  game.save.update = (patch) => {
    patches.push(patch)
    update(patch)
  }
  for (const bonus of [-1, 1.5, Infinity]) await assert.rejects(game.completeLevel(bonus), /bonus/i)
  await game.completeLevel(2 + 3)
  assert.deepEqual(patches, [{ level: 2, hints: 5 }])
  assert(!game.save.dirty)
  game.dispose()
  const next = await openProgress('puzzle', 'A')
  assert.deepEqual(next.save.data, { ...defaults, level: 2, hints: 5 })
  next.dispose()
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
    target + ' | first cloud restore waits for a local commit and retries without another read',
    async () => {
      const world = [{ ...document(12, 5), owner: 'A' }],
        d = device(target, world),
        events = []
      let blocked = true
      const save = d.open({
        store: {
          ...d.store,
          set(k, v) {
            if (blocked && !k.endsWith(':candidate')) throw Error('quota')
            d.store.set(k, v)
          },
        },
        onRestore: (data) => events.push(data.level),
      })
      const loads = [save.load(), save.load()]
      await Promise.all(loads.map((p) => assert.rejects(p, /quota/)))
      assert.match(save.error.message, /quota/)
      assert.equal(d.errors.length, 1)
      assert(save.dirty)
      assert.throws(() => save.data, /quota/)
      assert.throws(() => save.get('level'), /quota/)
      assert.throws(() => save.update({ level: 2 }), /quota/)
      await assert.rejects(save.sync(), /quota/)
      assert.throws(() => save.dispose(), /quota/)
      assert.equal(d.listeners(), 0)
      assert.equal(d.timer.tasks.size, 0)
      assert.deepEqual(events, [])
      d.hooks.read = () => {
        throw Error('offline')
      }
      blocked = false
      assert.equal((await save.load()).level, 12)
      assert.equal(save.get('level'), 12)
      assert.equal(save.error, undefined)
      assert.equal(d.listeners(), 2)
      assert(!save.dirty && !save.pending)
      assert.deepEqual(events, [12])
      assert.equal(d.calls.filter((v) => v === 'get').length, 1)
      assert.equal(world[0].revision, 5)
      assert.equal(d.timer.tasks.size, 0)
      save.dispose()
      const next = d.open()
      assert.equal((await next.load()).level, 12)
      next.dispose()
    },
  )

  test(
    target + ' | a hidden restore retries the migration locally before notifying or uploading',
    async () => {
      const world = [{ ...document(9), owner: 'A' }],
        d = device(target, world)
      let blocked = true,
        migrations = 0,
        restores = 0
      const save = d.open({
        version: 2,
        migrate: {
          1: (data) => {
            migrations++
            return { ...data, level: data.level + 1 }
          },
        },
        store: {
          ...d.store,
          set(k, v) {
            if (blocked) throw Error('quota')
            d.store.set(k, v)
          },
        },
        onRestore() {
          restores++
          throw Error('observer')
        },
      })
      const opening = save.load()
      d.hide()
      await assert.rejects(opening, /quota/)
      assert.equal(restores, 0)
      assert.equal(d.listeners(), 0)
      assert.equal(d.timer.tasks.size, 0)
      assert(!d.calls.includes('update'))
      d.show()
      blocked = false
      assert(save.flush())
      assert.equal((await save.load()).level, 10)
      assert.equal(restores, 1)
      assert.equal(migrations, 1)
      assert.deepEqual(
        d.errors.map((e) => e.message),
        ['quota', 'observer'],
      )
      assert(!save.dirty && save.pending)
      d.timer.run()
      await tick()
      assert(!save.pending)
      assert.equal(world[0].revision, 2)
      assert.equal(JSON.parse(world[0].payload).data.level, 10)
      save.dispose()
    },
  )

  test(target + ' | a store callback cannot apply a stale edit over a newer cloud snapshot', async () => {
    const world = [{ ...document(4), owner: 'A' }],
      d = device(target, world)
    const seed = d.open()
    await seed.load()
    seed.dispose()
    Object.assign(world[0], document(12, 2))
    const restored = []
    let rejected
    const save = d.open({
      store: {
        ...d.store,
        set(k, v) {
          d.store.set(k, v)
          if (!k.endsWith(':candidate')) return
          try {
            save.update({ level: save.data.level + 1 })
          } catch (error) {
            rejected = error
          }
        },
      },
      onRestore: (v) => restored.push(v.level),
    })
    assert.equal((await save.load()).level, 4)
    await tick()
    assert.match(rejected?.message ?? '', /restore in progress/)
    assert.deepEqual(restored, [12])
    assert.equal(save.data.level, 12)
    assert(!save.dirty && !save.pending)
    assert.equal(world[0].revision, 2)
    assert(!d.calls.includes('update'))
    save.dispose()
  })

  test(target + ' | local players keep their last good progress after a failed cloud restore', async () => {
    const world = [{ ...document(4), owner: 'A' }],
      d = device(target, world)
    const seed = d.open()
    await seed.load()
    seed.dispose()
    Object.assign(world[0], document(12, 2))
    const save = d.open({
      store: {
        ...d.store,
        set() {
          throw Error('quota')
        },
      },
    })
    assert.equal((await save.load()).level, 4)
    await tick()
    assert.match(save.error.message, /quota/)
    assert(!save.dirty)
    assert.equal(save.data.level, 4)
    save.dispose()
  })

  test(
    target + ' | a local edit during acknowledgement keeps the new revision and its own data',
    async () => {
      const world = [],
        d = device(target, world)
      let once = true
      const save = d.open({
        store: {
          ...d.store,
          set(k, v) {
            d.store.set(k, v)
            if (once && k.endsWith(':candidate') && JSON.parse(v).value.revision === 1) {
              once = false
              save.update({ level: 3 })
            }
          },
        },
      })
      await save.load()
      save.update({ level: 2 })
      await save.sync()
      assert.equal(save.data.level, 3)
      assert(save.pending && save.dirty)
      assert.equal(JSON.parse(world[0].payload).data.level, 2)
      await save.sync()
      assert.equal(world[0].revision, 2)
      assert.equal(JSON.parse(world[0].payload).data.level, 3)
      assert(!save.pending && !save.dirty)
      save.dispose()
    },
  )

  test(target + ' | failed lifecycle registration keeps load retryable', async () => {
    const d = device(target)
    const save = d.open({ cloud: undefined })
    const onHide = d.host.onHide
    d.host.onHide = () => {
      throw Error('register')
    }
    await assert.rejects(save.load(), /register/)
    assert.equal(d.listeners(), 0)
    assert.throws(() => save.update({ level: 2 }), /Load/)
    d.host.onHide = onHide
    await save.load()
    save.update({ level: 2 })
    d.hide()
    assert(!save.dirty)
    save.dispose()
    assert.equal(d.listeners(), 0)
  })

  test(target + ' | reject mixed cloud modes before I/O and keep existing database keys', async () => {
    const d = device(target)
    const mixed = { ...config, mode: 'server', service: 'trusted' }
    for (const cloud of [
      mixed,
      { ...mixed, mode: 'database' },
      { ...config, mode: 'database', path: '/old' },
    ])
      assert.throws(() => d.open({ cloud }), /cloud configuration/i)
    assert.equal(d.store.map.size, 0)
    assert.deepEqual(d.calls, [])
    const a = d.open({ cloud: { ...config, mode: 'database' } })
    await a.load()
    a.update({ level: 4 })
    a.dispose()
    const key = 'auto:' + JSON.stringify(['progress', 'A', false, target, 'demo', 'database', 'saves'])
    assert(d.store.get('tenon:puzzle:' + encodeURIComponent(key)))
    const b = d.open()
    assert.equal((await b.load()).level, 4)
    b.dispose()
    const local = runtime(
      target,
      target === 'wechat' ? { wx: d.host } : { tt: d.host },
      true,
    )('save').createGameSave({ ...base, cloud: mixed, store: memory(), clock: clock() })
    await local.load()
    assert.equal(await local.sync(), false)
    local.dispose()
  })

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

  test(target + ' | a disposed save cannot finish loading default progress', async () => {
    const d = device(target, [{ ...document(7), owner: 'A' }])
    const gate = deferred()
    d.hooks.read = () => gate.promise
    const save = d.open()
    const initial = save.load()
    const concurrent = save.load()
    save.dispose()
    gate.resolve()
    await Promise.all([initial, concurrent].map((p) => assert.rejects(p, /disposed/)))
    assert.equal(d.store.map.size, 0)
    assert(!d.listeners() && !d.timer.tasks.size)
  })

  test(target + ' | edits consumed by an active sync leave no redundant cloud timer', async () => {
    const world = [],
      d = device(target, world),
      save = d.open()
    await save.load()
    const gate = deferred()
    d.hooks.read = () => gate.promise
    const syncing = save.sync()
    await tick()
    save.update({ level: 2 })
    gate.resolve()
    await syncing
    assert.equal(JSON.parse(world[0].payload).data.level, 2)
    assert(!save.pending && !save.dirty)
    assert.equal(d.timer.tasks.size, 0)
    save.dispose()
  })

  test(target + ' | a verified upload survives a failed local acknowledgement and a later edit', async () => {
    const world = [],
      d = device(target, world)
    let blocked = true
    const save = d.open({
      store: {
        ...d.store,
        set(k, v) {
          if (blocked && JSON.parse(v).value.revision) throw Error('quota')
          d.store.set(k, v)
        },
      },
    })
    await save.load()
    save.update({ level: 2 })
    await assert.rejects(save.sync(), /quota/)
    assert.equal(world[0].revision, 1)
    assert(save.dirty && !save.pending)
    assert.equal(d.timer.tasks.size, 1)
    save.update({ level: 3 })
    blocked = false
    await save.sync()
    assert.equal(world[0].revision, 2)
    assert.equal(JSON.parse(world[0].payload).data.level, 3)
    assert(!save.pending && !save.dirty)
    assert.equal(save.error, undefined)
    assert.equal(d.timer.tasks.size, 0)

    // An acknowledgement only covers the revision returned by our write.
    save.update({ level: 4 })
    d.hooks.after = () => {
      blocked = true
    }
    await assert.rejects(save.sync(), /quota/)
    assert.equal(world[0].revision, 3)
    save.update({ level: 5 })
    blocked = false
    Object.assign(world[0], document(9, 4))
    await assert.rejects(save.sync(), /conflict/)
    assert.equal(save.conflict.level, 9)
    assert.equal(save.get('level'), 5)
    save.dispose()
  })

  test(target + ' | a read confirming a lost reply retries only the local acknowledgement', async () => {
    const world = [],
      d = device(target, world)
    let blocked = true
    const save = d.open({
      store: {
        ...d.store,
        set(k, v) {
          if (blocked && JSON.parse(v).value.revision) throw Error('quota')
          d.store.set(k, v)
        },
      },
    })
    await save.load()
    d.hooks.after = () => {
      throw Error('lost reply')
    }
    save.update({ level: 2 })
    await assert.rejects(save.sync(), /lost reply/)
    assert(save.pending)
    await assert.rejects(save.sync(), /quota/)
    assert(save.dirty && !save.pending)
    const calls = d.calls.length
    blocked = false
    d.timer.run()
    await tick()
    assert.equal(d.calls.length, calls)
    assert.equal(save.error, undefined)
    assert(!save.dirty && !save.pending)
    assert.equal(d.timer.tasks.size, 0)
    save.dispose()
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
    assert.equal(d.timer.tasks.size, 1)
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

  test(target + ' | the example can retry a cloud restore with the original slot', async () => {
    const d = device(target, [{ ...document(12), owner: 'A' }])
    const { openProgress } = d.load('examples/autosave')
    const errors = []
    const get = d.host.getStorageSync
    d.host.getStorageSync = (k) => {
      const value = get(k)
      if (value && k.endsWith(':candidate')) {
        d.host.getStorageSync = get
        throw Error('readback')
      }
      return value
    }
    const failed = await openProgress('puzzle', 'A', { [target]: 'demo' }, (e) => errors.push(e)).catch(
      (e) => e,
    )
    assert(failed instanceof Error)
    assert.match(failed.cause.message, /readback/)
    assert.deepEqual(errors, [failed.cause])
    assert.equal(d.listeners(), 0)
    const game = await failed.retry()
    assert.equal(game.save.data.level, 12)
    assert.equal(d.calls.filter((v) => v === 'get').length, 1)
    game.dispose()
    assert.equal(d.listeners(), 0)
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
