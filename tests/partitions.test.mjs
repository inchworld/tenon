import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, memory, deferred } from './runtime.mjs'

const { createStorage } = runtime()('storage')
const key = 'tenon:g:s:parts:'
const schema = { version: 1, valid: Number.isSafeInteger }
const open = (db, format = schema) => createStorage('g', db).partitioned('s', format)
const pause = async () => {}
function buy(slot, n) {
  slot.set('coins', 100 - n)
  slot.set('bag/0', n)
}
function balance(slot) {
  const snap = slot.read()
  if (!snap.found) return null
  const n = snap.value.get('bag/0')
  assert.equal(snap.value.get('coins') + n, 100)
  return n
}
function seed(db) {
  const slot = open(db)
  slot.set('stable', 1)
  buy(slot, 1)
  slot.flush()
  buy(slot, 2)
  slot.flush()
  return slot
}

test('parts | 1 MiB, only the touched page and previous outstanding mirror require I/O', async () => {
  const db = memory()
  const log = []
  let validations = 0
  const format = {
    version: 1,
    valid: (v) => {
      validations++
      return typeof v?.data === 'string'
    },
  }
  const slot = open(
    {
      ...db,
      get(k) {
        log.push(['get', k])
        return db.get(k)
      },
      set(k, v) {
        log.push(['set', k])
        assert(v.length < 34000)
        db.set(k, v)
      },
    },
    format,
  )
  const block = { data: 'a'.repeat(32768) }
  for (let i = 0; i < 32; i++) slot.set('part/' + i, block)
  block.data = 'changed after set'
  let frames = 0
  await slot.flushAsync(async () => {
    frames++
    assert(!open(db, format).read().found)
  })
  assert(frames > 3)
  const snap = slot.read()
  assert.equal(snap.value.get('part/0').data.length, 32768)
  snap.value.get('part/1').data = 'mutation'
  for (let n = 0; n < 6; n++) {
    log.length = validations = 0
    slot.set('part/' + n, { data: 'b'.repeat(32768) })
    assert(await slot.flushAsync(pause))
    assert.equal(validations, 1)
    const pages = log.filter(([, k]) => k.startsWith(key + 'p') && k !== key + 'pending')
    assert.equal(pages.length, n === 0 ? 2 : 4)
    assert.equal(db.map.size, 66)
  }
  assert.equal(slot.read().value.get('part/10').data.length, 32768)
  log.length = 0
  slot.set('part/0', { data: 'b'.repeat(32768) })
  assert(!slot.flush())
  assert(!slot.dirty)
  assert(!log.some(([op]) => op === 'set'))
})

test('parts | each storage failure leaves a complete previous or new batch, retry reclaims garbage', async () => {
  for (const initial of [true, false])
    for (const method of ['flush', 'flushAsync']) {
      for (let fail = 1; fail < 30; fail++) {
        const db = memory()
        if (!initial) seed(db)
        let calls = 0,
          hit = false
        const trap =
          (fn) =>
          (...args) => {
            if (++calls === fail) {
              hit = true
              throw Error('quota')
            }
            fn(...args)
          }
        const slot = open({ ...db, set: trap(db.set), remove: trap(db.remove) })
        buy(slot, 3)
        let failure
        try {
          await slot[method](pause)
        } catch (e) {
          failure = e
        }
        if (!hit) {
          assert(!failure)
          break
        }
        const after = balance(open(db))
        assert(after === 3 || after === (initial ? null : 2))
        if (failure) {
          assert.match(failure.message, /quota/)
          assert(slot.dirty)
        } else {
          assert.equal(after, 3)
          assert(!slot.dirty)
        }
        await slot[method](pause)
        assert.equal(balance(open(db)), 3)
        assert.equal(db.get(key + 'pending'), null)
        assert.equal(db.map.size, initial ? 6 : 8)
      }
    }
})

test('parts | process stops at every boundary, readers see only complete transactions', async () => {
  const db = memory()
  const slot = seed(db)
  buy(slot, 4)
  const checkpoints = []
  await slot.flushAsync(async () => {
    checkpoints.push(new Map(db.map))
    assert.equal(balance(slot), 2)
  })
  assert(checkpoints.length)
  for (const records of checkpoints) {
    const restart = memory()
    records.forEach((v, k) => restart.set(k, v))
    const reopened = open(restart)
    assert.equal(balance(reopened), 2)
    buy(reopened, 5)
    await reopened.flushAsync(pause)
    assert.equal(balance(reopened), 5)
    assert.equal(restart.map.size, 8)
  }
  assert.equal(balance(slot), 4)
})

test('parts | a valid JSON substitution, missing page or damaged manifest cannot blend generations', () => {
  for (const suffix of ['1', 'p1:2:coins', 'p1:2:bag%2F0', 'p1:1:stable']) {
    const db = memory()
    seed(db)
    if (suffix.endsWith('coins')) db.remove(key + suffix)
    else db.set(key + suffix, '999')
    const slot = open(db)
    const snap = slot.read()
    assert(snap.recovered)
    assert.equal(balance(slot), suffix.endsWith('stable') ? 2 : 1)
    assert.equal(snap.value.get('stable'), 1)
    buy(slot, 5)
    slot.flush()
    assert.equal(balance(open(db)), 5)
    assert.equal(open(db).read().value.get('stable'), 1)
  }
  const db = memory()
  seed(db)
  for (const side of [0, 1]) db.remove(key + 'p' + side + ':1:stable')
  assert.throws(() => open(db).read(), /corrupt/)
  assert.throws(() => open(db).set('coins', 0), /corrupt/)
})

test('parts | refused writes and future journals never overwrite committed records', async () => {
  for (const suffix of ['pending', 'p0:3:coins', 'p0:3:bag%2F0', '0']) {
    const db = memory()
    seed(db)
    const slot = open({
      ...db,
      set(k, v) {
        if (k !== key + suffix) db.set(k, v)
      },
    })
    buy(slot, 3)
    await assert.rejects(slot.flushAsync(pause), /verification/)
    assert.equal(balance(open(db)), 2)
    assert(slot.dirty)
  }
  for (const suffix of ['pending', '0', '1']) {
    const db = memory()
    seed(db)
    db.set(key + suffix, '{"version":3}')
    const before = [...db.map]
    assert.throws(() => open(db).flush(), /future/)
    assert.deepEqual([...db.map], before)
  }
})
test('parts | migration is explicit, validates, batches renames and keeps the preceding version', () => {
  const db = memory()
  seed(db)
  const before = [...db.map]
  const v2 = { ...schema, version: 2 }
  assert.throws(() => open(db, v2).read(), /missing migration/)
  assert.throws(
    () => open(db, { ...v2, migrate: { 1: () => new Map([['bad', null]]) } }).read(),
    /invalid value/,
  )
  const slot = open(db, { ...v2, migrate: { 1: (old) => new Map([['inventory', old.get('bag/0')]]) } })
  assert.equal(slot.read().value.get('inventory'), 2)
  assert(slot.dirty)
  assert.deepEqual([...db.map], before)
  assert(slot.flush())
  assert.throws(() => open(db).read(), /future/)
  assert.equal(open(db, v2).read().value.size, 1)
  slot.remove('inventory')
  slot.set('__proto__', 0)
  slot.set('x:y', 4)
  slot.set('x%3Ay', 3)
  slot.flush()
  assert.deepEqual(
    [...slot.read().value],
    [
      ['__proto__', 0],
      ['x:y', 4],
      ['x%3Ay', 3],
    ],
  )
  assert.equal(db.map.size, 6)
})

test('parts | migration stays dirty until a verified head publishes, including on cleanup failure', async () => {
  const db = memory()
  seed(db)
  const format = { ...schema, version: 2, migrate: { 1: (old) => new Map([['total', old.get('bag/0')]]) } }
  const slot = open(
    {
      ...db,
      remove(k) {
        if (JSON.parse(db.get(key + '0')).version === 2) throw Error('cleanup')
        db.remove(k)
      },
    },
    format,
  )
  assert.equal(slot.read().value.get('total'), 2)
  assert(slot.dirty)
  await assert.rejects(
    slot.flushAsync(async () => {
      assert(db.get(key + 'pending'))
      assert(slot.dirty)
      throw Error('paused')
    }),
    /paused/,
  )
  assert(slot.dirty)
  assert.equal(JSON.parse(db.get(key + '0')).version, 1)
  assert.equal(JSON.parse(db.get(key + '1')).version, 1)
  assert(slot.flush())
  assert(!slot.dirty)
  assert(db.get(key + 'pending'))
  assert.equal(open(db, format).read().value.get('total'), 2)
})

test('parts | newer requests survive awaits, overlapping flushes reject, hide preempts async', async () => {
  const db = memory()
  const slot = seed(db)
  buy(slot, 3)
  const gate = deferred()
  const pending = slot.flushAsync(() => gate.promise)
  await assert.rejects(slot.flushAsync(pause), /progress/)
  buy(slot, 4)
  gate.resolve()
  assert(await pending)
  assert.equal(balance(slot), 3)
  assert(slot.dirty)
  await assert.rejects(
    slot.flushAsync(async () => {
      buy(slot, 5)
      slot.flush()
    }),
    /changed/,
  )
  assert.equal(balance(slot), 5)
  assert(!slot.dirty)
  slot.defer('coins', () => {
    throw Error('supplier')
  })
  await assert.rejects(slot.flushAsync(pause), /supplier/)
  assert(slot.dirty)
  buy(slot, 6)
  await assert.rejects(
    slot.flushAsync(async () => {
      throw Error('pause')
    }),
    /pause/,
  )
  assert(slot.dirty)
  await slot.flushAsync(pause)
  assert.equal(balance(slot), 6)
})

test('parts | stale handles reject before or during a commit', async () => {
  const db = memory()
  const first = seed(db)
  buy(first, 3)
  const second = open(db)
  buy(second, 4)
  second.flush()
  assert.throws(() => first.flush(), /changed/)
  const third = open(db)
  buy(third, 5)
  await assert.rejects(
    third.flushAsync(async () => {
      const other = open(db)
      buy(other, 6)
      other.flush()
    }),
    /changed/,
  )
  assert.equal(balance(open(db)), 6)
  assert.throws(() => third.flush(), /changed/)
})

test('parts | interrupted bulk update leaves no orphan pages after restart and cleanup', async () => {
  const db = memory()
  const format = { version: 1, valid: (v) => typeof v === 'string' }
  const slot = open(db, format)
  for (let i = 0; i < 12; i++) slot.set(String(i), 'a'.repeat(32768))
  slot.flush()
  const baseline = [...db.map].sort()
  for (let i = 0; i < 12; i++) slot.defer(String(i), () => 'b'.repeat(32768))
  let stops = 0
  await slot.flushAsync(async () => {
    if (!db.get(key + 'pending')) return
    const restart = memory()
    db.map.forEach((v, k) => restart.set(k, v))
    const reopened = open(restart, format)
    assert(reopened.read().interrupted)
    assert(!reopened.flush())
    assert.deepEqual([...restart.map].sort(), baseline)
    stops++
  })
  assert(stops >= 3)
  assert.equal(db.map.size, baseline.length)
  assert.equal(slot.read().value.get('0')[0], 'b')
})

test('parts | 1500 deterministic restarts, no hybrid batches or leaked pages after cleanup', async () => {
  let seed = 424242
  function random(limit) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed % limit
  }
  const db = memory()
  let fail = 0
  const trap =
    (fn) =>
    (...args) => {
      if (--fail === 0) throw Error('injected')
      return fn(...args)
    }
  const store = { set: trap(db.set), remove: trap(db.remove), get: trap(db.get) }
  let previous = new Map()
  const normalized = (data) => JSON.stringify(Array.from(data).sort())
  for (let i = 0; i < 1500; i++) {
    const next = new Map(previous)
    const slot = open(store)
    for (let j = random(9); j >= 0; j--) {
      const id = String(random(24))
      if (random(3) === 0) {
        slot.remove(id)
        next.delete(id)
      } else {
        const n = random(100)
        slot.set(id, n)
        next.set(id, n)
      }
    }
    fail = random(44) + 1
    try {
      await slot.flushAsync(pause)
    } catch (e) {
      assert.equal(e.message, 'injected')
    }
    fail = 0
    const restart = open(store)
    const data = restart.read().value ?? new Map()
    assert([normalized(previous), normalized(next)].includes(normalized(data)), 'batch ' + i)
    restart.flush()
    assert.deepEqual(open(store).read().value ?? new Map(), data)
    previous = data
    const live = new Set()
    for (const side of [0, 1]) {
      const head = db.get(key + side)
      if (!head) continue
      live.add(key + side)
      for (const [id, generation] of JSON.parse(JSON.parse(head).body).refs)
        live.add(key + 'p' + side + ':' + generation + ':' + id)
    }
    assert.deepEqual(new Set(db.map.keys()), live)
  }
})

test('parts | unreadable journal never authorizes deletion or hides a committed batch', () => {
  const db = memory()
  seed(db)
  db.set(key + 'pending', 'bad')
  const before = [...db.map]
  const slot = open(db)
  assert.equal(balance(slot), 2)
  assert(slot.read().interrupted)
  assert.throws(() => slot.flush(), /corrupt journal/)
  assert.deepEqual([...db.map], before)
})

for (const target of ['web', 'wechat', 'douyin'])
  test(target + ' | compact inventory imports old slot once, old bytes remain readable', async () => {
    const db = memory()
    const host = { getStorageSync: db.get, setStorageSync: db.set, removeStorageSync: db.remove }
    const use = runtime(target, {
      wx: host,
      tt: host,
      localStorage: { getItem: db.get, setItem: db.set, removeItem: db.remove },
      requestAnimationFrame: (f) => setImmediate(f),
    })
    const { inventorySaves, openPagedInventory } = use('examples/release')
    const old = inventorySaves('game')
    const items = Array.from({ length: 1100 }, (_, id) => ({ id, amount: id + 1 }))
    await old.save({ revision: 2, items })
    const prior = [...db.map]
    const save = await openPagedInventory('game')
    assert.deepEqual(save.read().value.get('bag/2')[0], [1024, 1025])
    save.change(1, [{ id: 101, amount: 0 }], 3)
    assert(save.flushOnHide())
    const latest = (await openPagedInventory('game')).read()
    assert.equal(latest.value.get('revision'), 3)
    assert.deepEqual(latest.value.get('bag/1'), [[101, 0]])
    assert.equal(old.read().value.revision, 2)
    for (const [k, v] of prior) assert.equal(db.get(k), v)
  })
