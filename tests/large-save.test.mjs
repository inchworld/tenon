import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtime, deferred, memory } from './runtime.mjs'

const { createStorage } = runtime()('storage')
const key = 'tenon:game:large'
const schema = { version: 1, valid: Number.isSafeInteger }
const open = (db, format = schema) => createStorage('game', db).slot('large', format)
const pause = async () => {}
const row = (value, version = 1) => JSON.stringify({ version, value })

test('large save | 1 MiB snapshot, verified stages and byte-for-byte compatibility', async () => {
  const db = memory(),
    writes = []
  let step = 0
  const store = {
    ...db,
    set(k, v) {
      writes.push([step, k])
      db.set(k, v)
    },
  }
  const format = { version: 1, valid: (v) => typeof v?.data === 'string' }
  const slot = open(store, format)
  const previous = { data: 'a'.repeat(1024 * 1024) }
  const value = { data: 'b'.repeat(1024 * 1024) }
  slot.write(previous)
  writes.length = 0
  const expected = row(value)
  const saving = slot.writeAsync(value, async () => {
    step++
    const record = open(db, format).read()
    assert.equal(record.value.data, previous.data)
    assert.equal(record.interrupted, db.get(key + ':candidate') !== null)
  })
  value.data = 'mutated after invocation'
  await saving
  assert.deepEqual(
    writes.map(([, k]) => k),
    [key + ':candidate', key + ':backup', key],
  )
  assert.equal(new Set(writes.map(([i]) => i)).size, 3)
  assert.equal(db.get(key), expected)
  assert.equal(db.get(key + ':backup'), row(previous))
  assert.equal(db.get(key + ':candidate'), null)
  assert.equal(db.map.size, 2)
  writes.length = 0
  await slot.writeAsync(open(db, format).read().value, pause)
  assert.equal(writes.length, 0)
})

test('large save | no suspension with an uncommitted first draft, legacy and migrations checked', async () => {
  const db = memory()
  db.set('old', 'invalid')
  const slot = open(db, { ...schema, legacy: { key: 'old', decode: Number } })
  await assert.rejects(slot.writeAsync(8, pause), /legacy/)
  db.set('old', '7')
  await assert.rejects(
    slot.writeAsync(8, async () => {
      db.set('old', '9')
    }),
    /changed/,
  )
  assert.equal(db.map.size, 1)
  await slot.writeAsync(10, async () => assert.equal(db.get(key + ':candidate'), null))
  assert.equal(db.get('old'), '9')
  assert.equal(slot.read().value, 10)
  const upgraded = { version: 2, valid: Number.isSafeInteger }
  await assert.rejects(open(db, upgraded).writeAsync(11, pause), /missing migration/)
  await open(db, { ...upgraded, migrate: { 1: (n) => n + 1 } }).writeAsync(12, pause)
  assert.equal(db.get(key + ':backup'), row(10))
  await assert.rejects(slot.writeAsync(1, pause), /future/)
  db.set(key, '?')
  await slot.writeAsync(13, pause)
  assert.equal(db.get(key + ':backup'), row(10))
  assert.equal(slot.read().value, 13)
})

test('large save | async and sync agree on invalid, interrupted and mixed-version records', async () => {
  const format = {
    ...schema,
    version: 2,
    migrate: { 1: (n) => n + 1 },
    legacy: { key: 'old', decode: Number },
  }
  const cases = [null, '!', row(1), row(3, 2), row(4, 2), row(null, 2), row(1, 3)]
  async function result(method, records, value) {
    const db = memory()
    for (const [k, v] of records) if (v !== null) db.set(k, v)
    let error
    try {
      await open(db, format)[method](value, pause)
    } catch (e) {
      error = e.message
    }
    return { error, records: [...db.map] }
  }
  for (const active of cases)
    for (const backup of cases)
      for (const draft of cases)
        for (const legacy of [null, '7', '?']) {
          const records = [
            [key, active],
            [key + ':backup', backup],
            [key + ':candidate', draft],
            ['old', legacy],
          ]
          for (const value of [3, 5, NaN]) {
            const expected = await result('write', records, value)
            assert.deepEqual(await result('writeAsync', records, value), expected)
          }
        }
})

test('large save | interrupted storage operations leave the same records as synchronous writes', async () => {
  for (const method of ['write', 'writeAsync']) {
    for (let fail = 1; fail <= 4; fail++) {
      const db = memory()
      open(db).write(1)
      let count = 0
      const wrap =
        (fn) =>
        (...args) => {
          if (++count === fail) throw Error('quota')
          fn(...args)
        }
      const slot = open({ ...db, set: wrap(db.set), remove: wrap(db.remove) })
      await assert.rejects(async () => slot[method](2, pause), /quota/)
      const record = open(db).read()
      assert.equal(record.value, fail === 4 ? 2 : 1)
      assert.equal(record.interrupted, fail > 1)
      assert.equal(db.get(key + ':backup'), fail >= 3 ? row(1) : null)
      assert.equal(db.get(key + ':candidate'), fail > 1 ? row(2) : null)
      await slot.writeAsync(3, pause)
      assert.equal(open(db).read().value, 3)
    }
  }
})

test('large save | verify every write and preserve interrupted drafts on readback failure', async () => {
  for (const suffix of [':candidate', ':backup', '']) {
    const db = memory()
    open(db).write(1)
    const slot = open({
      ...db,
      set(k, v) {
        if (k !== key + suffix) db.set(k, v)
      },
    })
    await assert.rejects(slot.writeAsync(2, pause), /verification failed/)
    assert.equal(open(db).read().value, 1)
    if (suffix !== ':candidate') assert.equal(db.get(key + ':candidate'), row(2))
  }
})

test('large save | reject stale resumes at every boundary without overwriting any external record', async () => {
  for (const suffix of ['', ':backup', ':candidate']) {
    for (let stage = 1; stage <= 4; stage++) {
      const db = memory()
      const slot = open(db)
      slot.write(1)
      let step = 0,
        before
      await assert.rejects(
        slot.writeAsync(2, async () => {
          if (++step === stage) {
            db.set(key + suffix, row(99, 3))
            before = [...db.map]
          }
        }),
        /changed/,
      )
      assert.deepEqual([...db.map], before)
    }
  }
})

test('large save | overlapping requests, newer deferred values and synchronous preemption', async () => {
  const db = memory(),
    slot = open(db)
  slot.write(0)
  let n = 1
  const snapshot = () => n
  slot.defer(snapshot)
  const gate = deferred()
  const first = slot.flushAsync(() => gate.promise)
  await assert.rejects(slot.flushAsync(pause), /in progress/)
  await assert.rejects(slot.writeAsync(9, pause), /in progress/)
  n = 2
  slot.defer(snapshot)
  gate.resolve()
  assert(await first)
  assert.equal(slot.read().value, 1)
  assert(slot.dirty)
  await assert.rejects(
    slot.flushAsync(async () => {
      throw Error('suspended')
    }),
    /suspended/,
  )
  assert(slot.dirty)
  await assert.rejects(
    slot.flushAsync(async () => {
      if (db.get(key + ':candidate')) {
        slot.defer(() => 3)
        assert(slot.flush())
      }
    }),
    /changed/,
  )
  assert.equal(slot.read().value, 3)
  assert(!slot.dirty)
  assert.equal(await slot.flushAsync(pause), false)
  await assert.rejects(
    slot.writeAsync(4, async () => slot.write(3)),
    /changed/,
  )
  assert.equal(slot.read().value, 3)
})

test('large save | snapshot errors release the writer and a replacement survives a flush', async () => {
  const slot = open(memory())
  slot.defer(() => {
    throw Error('snapshot')
  })
  await assert.rejects(slot.flushAsync(pause), /snapshot/)
  assert(slot.dirty)
  await assert.rejects(slot.writeAsync(NaN, pause), /invalid value/)
  assert.equal(slot.read().found, false)
  slot.defer(() => {
    slot.defer(() => 2)
    return 1
  })
  assert(await slot.flushAsync(pause))
  assert.equal(slot.read().value, 1)
  assert(slot.dirty)
  assert(await slot.flushAsync(pause))
  assert.equal(slot.read().value, 2)
  assert(!slot.dirty)
})

test('large save | missing or paused frame callbacks still allow a save', async () => {
  for (const requestAnimationFrame of [undefined, () => {}]) {
    const times = []
    const use = runtime('web', {
      requestAnimationFrame,
      setTimeout(fn, ms) {
        times.push(ms)
        queueMicrotask(fn)
      },
    })
    const slot = use('storage').createStorage('game', memory()).slot('large', schema)
    await slot.writeAsync(1)
    assert.equal(slot.read().value, 1)
    assert(times.length > 0 && times.every((t) => t > 0))
  }
})

for (const target of ['web', 'wechat', 'douyin']) {
  test(target + ' | large save uses the frame scheduler and existing platform keys', async () => {
    const db = memory()
    const host = { getStorageSync: db.get, setStorageSync: db.set, removeStorageSync: db.remove }
    let frames = 0
    const use = runtime(target, {
      wx: host,
      tt: host,
      localStorage: { getItem: db.get, setItem: db.set, removeItem: db.remove },
      requestAnimationFrame(fn) {
        frames++
        setImmediate(fn)
      },
    })
    const slot = use('storage').createStorage('game').slot('large', schema)
    slot.write(1)
    await slot.writeAsync(2)
    assert(frames >= 3)
    assert.equal(db.get(key), row(2))
    assert.equal(db.get(key + ':backup'), row(1))
    assert.equal(db.map.size, 2)
  })
}
