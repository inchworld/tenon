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

test('large save | retrying a published value only clears its draft and preserves the backup', async () => {
  for (const method of ['write', 'writeAsync']) {
    const db = memory()
    open(db).write(1)
    let writes = 0,
      blocked = true
    const slot = open({
      ...db,
      set(k, v) {
        writes++
        db.set(k, v)
      },
      remove(k) {
        if (blocked) throw Error('cleanup')
        db.remove(k)
      },
    })
    await assert.rejects(async () => slot[method](2, pause), /cleanup/)
    assert.equal(slot.read().value, 2)
    assert.equal(db.get(key + ':candidate'), row(2))
    blocked = false
    writes = 0
    await slot[method](2, pause)
    assert.equal(writes, 0)
    assert.equal(db.get(key + ':candidate'), null)
    assert.equal(db.get(key + ':backup'), row(1))
    db.set(key + ':candidate', row(2, 3))
    await assert.rejects(async () => slot[method](2, pause), /future/)
    assert.equal(db.get(key + ':candidate'), row(2, 3))
  }
})

function countedStorage() {
  let parses = 0
  const { createStorage } = runtime('web', {
    JSON: {
      stringify: JSON.stringify,
      parse(raw) {
        parses++
        return JSON.parse(raw)
      },
    },
  })('storage')
  return { createStorage, count: () => parses }
}

test('large save | identical backup shares a version check but never a mutable value', () => {
  const { createStorage, count } = countedStorage()
  const db = memory()
  db.set(key, row({ n: 1 }))
  db.set(key + ':backup', db.get(key))
  db.set(key + ':candidate', row({ n: 2 }))
  for (const recover of [false, true]) {
    let calls = 0
    const slot = createStorage('game', db).slot('large', {
      version: 1,
      valid(v) {
        if (++calls === 1 && recover) {
          v.n = 99
          return false
        }
        return v.n === 1
      },
    })
    const before = count()
    assert.deepEqual(slot.read(), { found: true, value: { n: 1 }, recovered: recover, interrupted: true })
    assert.equal(count() - before, recover ? 2 : 1)
  }
})

test('large save | retry revalidates matching bytes but writes only missing journal stages', async () => {
  const { createStorage, count } = countedStorage()
  for (const method of ['write', 'writeAsync']) {
    for (const failure of [key + ':backup', key]) {
      for (const changed of [false, true]) {
        const db = memory(),
          writes = []
        let blocked = false,
          valid = true
        const slot = createStorage('game', {
          ...db,
          set(k, raw) {
            if (blocked && k === failure) throw Error('quota')
            writes.push(k)
            db.set(k, raw)
          },
        }).slot('large', { version: 1, valid: (v) => valid && typeof v?.items === 'string' })
        const items = 'a'.repeat(65536)
        const old = { items, n: 1 },
          next = { items, n: 2 }
        slot.write(old)
        blocked = true
        await assert.rejects(async () => slot[method](next, pause), /quota/)
        blocked = false
        valid = false
        writes.length = 0
        await assert.rejects(async () => slot[method](next, pause), /invalid value/)
        assert.deepEqual(writes, [])
        valid = true
        const before = count()
        if (changed) next.n++
        await slot[method](next, pause)
        assert.equal(count() - before, changed ? 2 : 1)
        assert.deepEqual(writes, [
          ...(changed ? [key + ':candidate'] : []),
          ...(failure === key ? [] : [key + ':backup']),
          key,
        ])
        assert.equal(db.get(key), row(next))
        assert.equal(db.get(key + ':backup'), row(old))
        assert.equal(db.get(key + ':candidate'), null)
      }
    }
  }
})

test('large save | reused candidate and backup must still match after validation', () => {
  for (const suffix of [':candidate', ':backup']) {
    const db = memory()
    let change = false
    const slot = open(db, {
      version: 1,
      valid(n) {
        if (change) db.set(key + suffix, row(3, 2))
        return Number.isSafeInteger(n)
      },
    })
    slot.write(1)
    db.set(key + ':backup', row(1))
    db.set(key + ':candidate', row(2))
    change = true
    assert.throws(() => slot.write(2), /verification failed/)
    assert.equal(db.get(key + suffix), row(3, 2))
    assert.equal(db.get(key), row(1))
  }
})

test('large save | store and supplier callbacks cannot nest writes inside a journal step', async () => {
  for (const method of ['flush', 'flushAsync']) {
    const db = memory()
    open(db).write(1)
    let attempts = 0
    const slot = open({
      ...db,
      set(k, v) {
        db.set(k, v)
        if (k !== key + ':backup' || attempts) return
        attempts++
        assert.throws(() => slot.write(3), /in progress/)
        slot.defer(() => 4)
      },
    })
    slot.defer(() => {
      assert.equal(slot.read().value, 1)
      assert.throws(() => slot.write(5), /in progress/)
      return 2
    })
    assert(await slot[method](pause))
    assert.equal(attempts, 1)
    assert.equal(slot.read().value, 2)
    assert(slot.dirty)
    assert(slot.flush())
    assert.equal(slot.read().value, 4)
    assert(!slot.dirty)
  }
})

test('large save | migration callbacks cannot replace a slot during its read-time commit', () => {
  const db = memory()
  open(db).write(1)
  let nested = false
  const slot = open(db, {
    ...schema,
    version: 2,
    migrate: {
      1(value) {
        if (!nested) {
          nested = true
          assert.throws(() => slot.write(99), /in progress/)
        }
        return value + 1
      },
    },
  })
  assert.equal(slot.read().value, 2)
  assert.equal(db.get(key + ':backup'), row(1))
  slot.write(3)
  assert.equal(slot.read().value, 3)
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

test('large save | only the original writer can resume its first verified candidate', async () => {
  for (const method of ['write', 'writeAsync']) {
    for (const change of ['none', 'newer', 'legacy', 'draft', 'future', 'active', 'backup', 'version']) {
      const db = memory()
      db.set('old', '4')
      const format = { ...schema, legacy: { key: 'old', decode: Number } }
      let fail = true
      const slot = open(
        {
          ...db,
          set(k, v) {
            if (fail && k === key) throw Error('quota')
            db.set(k, v)
          },
        },
        format,
      )
      await assert.rejects(async () => slot[method](5, pause), /quota/)
      fail = false
      assert.equal(db.get(key), null)
      assert.equal(db.get(key + ':candidate'), row(5))
      const other = open(db, format)
      assert.throws(() => other.read(), /interrupted/)
      assert.throws(() => other.write(5), /interrupted/)
      if (change === 'none' || change === 'newer') {
        const value = change === 'newer' ? 6 : 5
        await slot[method](value, pause)
        assert.equal(other.read().value, value)
        assert.equal(db.get('old'), '4')
        assert.equal(db.get(key + ':candidate'), null)
        continue
      }
      if (change === 'legacy') db.set('old', '7')
      if (change === 'draft') db.set(key + ':candidate', row(7))
      if (change === 'future') db.set(key + ':candidate', row(7, 2))
      if (change === 'active') db.set(key, row(7))
      if (change === 'backup') db.set(key + ':backup', row(7))
      if (change === 'version') format.version++
      const before = [...db.map]
      await assert.rejects(async () => slot[method](5, pause), /changed|interrupted|future/)
      assert.deepEqual([...db.map], before)
    }
  }
})

test('large save | a failed first candidate readback can be retried only by its writer', async () => {
  for (const method of ['write', 'writeAsync']) {
    for (const change of ['none', 'newer', 'active', 'backup', 'draft', 'legacy', 'legacy key', 'version']) {
      const db = memory()
      db.set('old', '4')
      const format = { ...schema, legacy: { key: 'old', decode: Number } }
      let fail = true
      const slot = open(
        {
          ...db,
          get(k) {
            const value = db.get(k)
            if (fail && k === key + ':candidate' && value !== null) {
              fail = false
              throw Error('candidate readback')
            }
            return value
          },
        },
        format,
      )
      await assert.rejects(async () => slot[method](5, pause), /candidate readback/)
      assert.equal(db.get(key), null)
      assert.equal(db.get(key + ':candidate'), row(5))
      assert.throws(() => open(db, format).write(5), /interrupted/)
      if (change === 'none' || change === 'newer') {
        const value = change === 'newer' ? 6 : 5
        await slot[method](value, pause)
        assert.equal(open(db, format).read().value, value)
        assert.equal(db.get(key + ':candidate'), null)
        assert.equal(db.get('old'), '4')
        continue
      }
      if (change === 'active') db.set(key, row(5))
      if (change === 'backup') db.set(key + ':backup', row(4))
      if (change === 'draft') db.set(key + ':candidate', row(6))
      if (change === 'legacy') db.set('old', '7')
      if (change === 'legacy key') {
        db.set('other', '4')
        format.legacy.key = 'other'
      }
      if (change === 'version') format.version++
      const before = [...db.map]
      await assert.rejects(async () => slot[method](6, pause), /changed|interrupted|future/)
      assert.deepEqual([...db.map], before)
    }
  }
})

test('large save | a draft never becomes owned if the first set did not succeed', () => {
  for (const failure of ['throw', 'no-op']) {
    const db = memory()
    let fail = true
    const slot = open({
      ...db,
      set(k, v) {
        if (fail) {
          fail = false
          if (failure === 'throw') throw Error('set failed')
          return
        }
        db.set(k, v)
      },
    })
    assert.throws(() => slot.write(5), /failed/)
    if (failure === 'throw') {
      db.set(key + ':candidate', row(5))
      assert.throws(() => slot.write(6), /interrupted/)
      assert.equal(db.get(key), null)
    } else {
      slot.write(6)
      assert.equal(slot.read().value, 6)
    }
  }
})

test('large save | interrupted legacy reads can only resume the same decoded import', () => {
  for (const source of ['same', 'changed', 'different write']) {
    const db = memory()
    db.set('old', '4')
    let fail = true
    const format = { ...schema, legacy: { key: 'old', decode: Number } }
    const slot = open(
      {
        ...db,
        set(k, v) {
          if (fail && k === key) throw Error('quota')
          db.set(k, v)
        },
      },
      format,
    )
    assert.throws(() => (source === 'different write' ? slot.write(9) : slot.read()), /quota/)
    fail = false
    assert.throws(() => open(db, format).read(), /interrupted/)
    if (source === 'changed') format.legacy.decode = () => 7
    if (source === 'same') {
      assert.equal(slot.read().value, 4)
      assert.equal(db.get(key + ':candidate'), null)
      assert.equal(db.get(key), row(4))
    } else {
      const before = [...db.map]
      assert.throws(() => slot.read(), /interrupted/)
      assert.deepEqual([...db.map], before)
    }
  }
})

test('large save | first write verification and legacy import can be retried by the same slot', () => {
  const db = memory()
  db.set('old', '4')
  let fail = true
  const slot = open(
    {
      ...db,
      get(k) {
        if (fail && k === key && db.get(k) !== null) {
          fail = false
          throw Error('readback')
        }
        return db.get(k)
      },
    },
    { ...schema, legacy: { key: 'old', decode: Number } },
  )
  assert.throws(() => slot.read(), /readback/)
  assert.equal(slot.read().value, 4)
  slot.write(5)
  assert.equal(slot.read().value, 5)
  assert.equal(db.get(key + ':backup'), row(4))
  assert.equal(db.get(key + ':candidate'), null)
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
  for (const method of ['flush', 'flushAsync']) {
    slot.defer(() => {
      slot.defer(() => 2)
      return 1
    })
    assert(await slot[method](pause))
    assert.equal(slot.read().value, 1)
    assert(slot.dirty)
    assert(await slot[method](pause))
    assert.equal(slot.read().value, 2)
    assert(!slot.dirty)
  }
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
