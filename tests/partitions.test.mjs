import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime, memory, deferred } from './runtime.mjs'

const { createStorage } = runtime()('storage')
const key = 'tenon:g:s:parts:'
const schema = { version: 1, valid: Number.isSafeInteger }
const open = (db, format = schema) => createStorage('g', db).partitioned('s', format)
const pause = async () => {}
const pages = { version: 1, valid: (v) => typeof v?.data === 'string' }
function bulk(db) {
  const slot = open(db, pages)
  for (let i = 0; i < 32; i++) slot.set(String(i), { data: String(i).repeat(32768).slice(0, 32768) })
  slot.flush()
  return slot
}

test('parts | checksums match v1.2.1 for odd, even, escaped and non-ASCII strings', () => {
  const db = memory()
  const slot = open(db, { version: 1, valid: (v) => typeof v === 'string' })
  const values = ['', 'a', 'ab', '中文😀', '\u0000x', 'a'.repeat(32767)]
  values.forEach((value, i) => slot.set(String(i), value))
  slot.flush()
  // Captured with the v1.2.1 writer, independent of the current reader.
  const row = JSON.parse(db.get(key + '0'))
  assert.equal(row.check, 2571099300)
  assert.deepEqual(
    JSON.parse(row.body).refs.map((ref) => ref[2]),
    [4291472005, 1637994474, 4200116760, 787668118, 523774684, 3278809388],
  )
})

test('parts | sliced reads bound page work, keep independent values and exclude uncommitted edits', async () => {
  const db = memory()
  let reads = 0,
    pauses = 0
  const store = {
    ...db,
    get(k) {
      if (/^p[01]:/.test(k.slice(key.length))) reads++
      return db.get(k)
    },
  }
  assert.deepEqual(await open(store, pages).readAsync(pause), { found: false })
  bulk(db)
  const slot = open(store, pages)
  const snap = await slot.readAsync(async () => {
    assert(reads > 0 && reads <= 4)
    reads = 0
    pauses++
  })
  assert(pauses >= 7 && reads <= 4)
  assert.deepEqual(snap, slot.read())
  snap.value.get('2').data = 'changed'
  slot.set('2', { data: 'next' })
  assert.equal((await slot.readAsync(pause)).value.get('2').data, '2'.repeat(32768))
  assert(slot.dirty)
  assert(slot.flush())
  assert.equal(slot.read().value.get('2').data, 'next')
})

test('parts | tiny pages share head checks but still parse and validate every committed value', async () => {
  const db = memory()
  let reads = 0,
    parses = 0,
    validations = 0
  const { createStorage } = runtime('web', {
    JSON: {
      stringify: JSON.stringify,
      parse(raw) {
        parses++
        return JSON.parse(raw)
      },
    },
  })('storage')
  const slot = createStorage('g', {
    ...db,
    get(k) {
      if (k === key + '0' || k === key + '1' || k === key + 'pending') reads++
      return db.get(k)
    },
  }).partitioned('s', {
    version: 1,
    valid(value) {
      validations++
      return Number.isSafeInteger(value)
    },
  })
  for (let i = 0; i < 257; i++) slot.set(String(i), i)
  slot.flush()
  reads = parses = validations = 0
  const stops = []
  const snap = await slot.readAsync(async () => stops.push(validations))
  assert.deepEqual(stops, [128, 256])
  assert.equal(reads, 3 * (1 + stops.length + 1))
  assert.equal(parses, 257)
  assert.equal(validations, 257)
  assert.equal(snap.value.get('256'), 256)
  const other = open(db)
  other.set('256', 500)
  other.flush()
  assert.equal(slot.read().value.get('256'), 500)
})

test('parts | a fallback to an older schema keeps small migration batches', async () => {
  const db = memory()
  const first = open(db)
  for (let i = 0; i < 97; i++) first.set(String(i), i)
  first.flush()
  const format = { ...schema, version: 2, migrate: { 1: (v) => v } }
  const next = open(db, format)
  next.set('0', 100)
  next.flush()
  db.remove(key + 'p1:2:0')
  let reads = 0,
    total = 0
  const reader = open(
    {
      ...db,
      get(k) {
        if (k.startsWith(key + 'p0:')) reads++
        return db.get(k)
      },
    },
    format,
  )
  const snap = await reader.readAsync(async () => {
    assert(reads <= 32)
    total += reads
    reads = 0
  })
  assert.equal(total, 97)
  assert(snap.recovered && reader.dirty)
  assert.equal(snap.value.get('0'), 0)
})

test('parts | warm and sliced reads detect damaged pages even after caching', async () => {
  const db = memory()
  const slot = bulk(db)
  const before = slot.read()
  db.set(key + 'p0:1:0', '{"data":"wrong"}')
  const mirror = await slot.readAsync(pause)
  assert(mirror.recovered)
  assert.deepEqual(mirror.value, before.value)
  assert(slot.read().recovered)
  db.remove(key + 'p1:1:0')
  await assert.rejects(slot.readAsync(pause), /corrupt/)
  assert.throws(() => slot.set('1', { data: 'no' }), /corrupt/)
  assert.throws(() => slot.read(), /corrupt/)
})

test('parts | earlier scans cannot undo a repair request or reset a pending writer baseline', async () => {
  const db = memory()
  const slot = bulk(db)
  const gate = deferred()
  const reading = slot.readAsync(() => gate.promise)
  db.set(key + 'p0:1:0', 'null')
  assert(slot.read().recovered)
  gate.resolve()
  await reading
  assert(slot.flush())
  assert(!slot.read().recovered)
  slot.set('1', { data: 'local' })
  const other = open(db, pages)
  await assert.rejects(
    slot.readAsync(async () => {
      other.set('1', { data: 'external' })
      other.flush()
    }),
    /changed/,
  )
  assert.throws(() => slot.flush(), /changed/)
  assert(slot.dirty)
  assert.equal(other.read().value.get('1').data, 'external')
})

test('parts | a suspended read never publishes a stale head or loses queued changes', async () => {
  for (const side of ['0', '1', 'pending', 'version', 'commit', 'pause']) {
    const db = memory()
    const slot = bulk(db)
    const format = { ...pages }
    const reader = open(db, format)
    await assert.rejects(
      reader.readAsync(async () => {
        if (side === 'pause') throw Error('paused')
        if (side === 'version') format.version++
        else if (side === 'commit') {
          slot.set('0', { data: 'replacement' })
          slot.flush()
        } else db.set(key + side, 'changed')
      }),
      /changed|paused/,
    )
    if (side === 'commit') assert.equal(reader.read().value.get('0').data, 'replacement')
    if (side === 'pause') assert.equal((await reader.readAsync(pause)).value.size, 32)
    assert(!reader.dirty)
  }
  const db = memory()
  const slot = bulk(db)
  const gate = deferred()
  const pending = slot.readAsync(() => gate.promise)
  slot.set('0', { data: 'new' })
  slot.flush()
  slot.set('1', { data: 'queued' })
  gate.resolve()
  await assert.rejects(pending, /changed/)
  assert(slot.dirty)
  assert(slot.flush())
  assert.equal(slot.read().value.get('1').data, 'queued')
})

test('parts | a sliced migration stays dirty until published and never exposes an abandoned scan', async () => {
  const db = memory()
  bulk(db)
  let migrations = 0
  const slot = open(db, {
    ...pages,
    version: 2,
    migrate: {
      1: (old) => {
        migrations++
        return new Map([['new', old.get('1')]])
      },
    },
  })
  await assert.rejects(
    slot.readAsync(async () => {
      throw Error('cancel')
    }),
    /cancel/,
  )
  assert(!slot.dirty)
  const result = await slot.readAsync(pause)
  assert(slot.dirty)
  assert.equal(result.value.get('new').data, '1'.repeat(32768))
  result.value.clear()
  assert(slot.flush())
  assert.equal(migrations, 1)
  assert.equal(slot.read().value.size, 1)
  assert(!slot.dirty)
})

test('parts | a later async scan owns the migration even if an earlier reader finishes first', async () => {
  const db = memory()
  const initial = open(db)
  for (let i = 0; i < 33; i++) initial.set('p' + i, i)
  initial.flush()
  let attempt = 0
  const slot = open(db, {
    ...schema,
    version: 2,
    migrate: { 1: () => new Map([['attempt', ++attempt]]) },
  })
  const gate = deferred()
  const first = slot.readAsync(() => gate.promise)
  const next = slot.readAsync(() => gate.promise)
  gate.resolve()
  const [a, b] = await Promise.all([first, next])
  assert.equal(a.value.get('attempt'), 1)
  assert.equal(b.value.get('attempt'), 2)
  slot.set('more', 3)
  slot.flush()
  assert.deepEqual(
    [...slot.read().value],
    [
      ['attempt', 2],
      ['more', 3],
    ],
  )
})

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

test('parts | pending changes cannot follow a fallback to a different revision', async () => {
  for (const method of ['read', 'readAsync']) {
    const db = memory()
    const slot = seed(db)
    slot.set('coins', 99)
    db.remove(key + 'p1:2:bag%2F0')
    const before = [...db.map]
    await assert.rejects(async () => slot[method](pause), /changed/)
    assert.throws(() => slot.flush(), /changed/)
    assert(slot.dirty)
    assert.deepEqual([...db.map], before)
    assert.equal(balance(open(db)), 1)
  }
  const db = memory()
  const slot = seed(db)
  buy(slot, 3)
  db.remove(key + 'p1:1:stable')
  assert((await slot.readAsync(pause)).recovered)
  assert(slot.flush())
  assert.equal(balance(open(db)), 3)
})

test('parts | an interrupted writer cannot resume over a replacement save', async () => {
  for (const failure of ['pause', 'write', 'verification']) {
    const db = memory()
    seed(db)
    let once = true
    const slot = open({
      ...db,
      set(k, v) {
        if (once && k === key + 'p0:3:coins' && failure !== 'pause') {
          once = false
          if (failure === 'write') throw Error('quota')
          return
        }
        db.set(k, v)
      },
    })
    slot.set('coins', 97)
    await assert.rejects(
      slot.flushAsync(async () => {
        if (failure === 'pause') throw Error('pause')
      }),
      /quota|verification|pause/,
    )
    const replacement = open(db)
    buy(replacement, 4)
    replacement.flush()
    const before = [...db.map]
    await assert.rejects(slot.readAsync(pause), /changed/)
    assert.throws(() => slot.flush(), /changed/)
    assert(slot.dirty)
    assert.deepEqual([...db.map], before)
    assert.equal(balance(open(db)), 4)
  }
})

test('parts | interrupted publication can be confirmed without replaying a supplier', async () => {
  for (const first of [true, false]) {
    const db = memory()
    if (!first) seed(db)
    let fail = false,
      calls = 0
    const slot = open({
      ...db,
      set(k, v) {
        db.set(k, v)
        if (k === key + '0') fail = true
      },
      get(k) {
        if (fail && k === key + '0') {
          fail = false
          throw Error('readback')
        }
        return db.get(k)
      },
    })
    slot.defer('coins', () => 100 - ++calls)
    slot.set('bag/0', 1)
    await assert.rejects(slot.flushAsync(pause), /readback/)
    assert(slot.dirty)
    slot.set('extra', 42)
    assert(slot.flush())
    assert.equal(calls, 1)
    assert.equal(balance(open(db)), 1)
    assert.equal(open(db).read().value.get('extra'), 42)
    assert.equal(db.get(key + 'pending'), null)
  }
})

test('parts | a fallback observed while a writer is suspended stops its publication', async () => {
  for (const method of ['read', 'readAsync']) {
    const db = memory()
    const slot = seed(db)
    slot.set('extra', 42)
    await assert.rejects(
      slot.flushAsync(async () => {
        db.remove(key + 'p1:2:bag%2F0')
        await assert.rejects(async () => slot[method](pause), /changed/)
      }),
      /changed/,
    )
    assert(slot.dirty)
    assert.throws(() => slot.flush(), /changed/)
    assert.equal(balance(open(db)), 1)
    assert(!open(db).read().value.has('extra'))
  }
})

test('parts | queued edits survive a completed first mirror or cleanup with a lost reply', async () => {
  for (const failure of ['mirror', 'cleanup']) {
    const db = memory()
    let once = true
    const slot = open({
      ...db,
      get(k) {
        const v = db.get(k)
        if (once && failure === 'mirror' && k === key + '1' && v) {
          once = false
          throw Error('mirror')
        }
        return v
      },
      remove(k) {
        db.remove(k)
        if (once && failure === 'cleanup' && k === key + 'pending') {
          once = false
          throw Error('cleanup')
        }
      },
    })
    buy(slot, 1)
    assert(await slot.flushAsync(async () => buy(slot, 2)))
    assert(!once && slot.dirty)
    assert.equal(balance(open(db)), 1)
    assert(slot.flush())
    assert.equal(balance(open(db)), 2)
  }
})

test('parts | clearing an interrupted journal can be retried after a lost deletion reply', async () => {
  const db = memory()
  const previous = seed(db)
  buy(previous, 3)
  await assert.rejects(
    previous.flushAsync(async () => {
      throw Error('pause')
    }),
    /pause/,
  )
  let once = true
  const slot = open({
    ...db,
    remove(k) {
      db.remove(k)
      if (once && k === key + 'pending') {
        once = false
        throw Error('cleanup')
      }
    },
  })
  buy(slot, 4)
  assert.throws(() => slot.flush(), /cleanup/)
  assert(slot.dirty)
  assert(slot.flush())
  assert.equal(balance(open(db)), 4)
})

test('parts | edits queued during migration survive a failed head readback', async () => {
  const db = memory()
  seed(db)
  let fail = false
  const slot = open(
    {
      ...db,
      set(k, v) {
        db.set(k, v)
        if (k === key + '0') fail = true
      },
      get(k) {
        if (fail && k === key + '0') {
          fail = false
          throw Error('readback')
        }
        return db.get(k)
      },
    },
    { ...schema, version: 2, migrate: { 1: (v) => v } },
  )
  slot.read()
  await assert.rejects(
    slot.flushAsync(async () => slot.set('extra', 3)),
    /readback/,
  )
  assert(slot.flush())
  assert.equal(slot.read().value.get('extra'), 3)
  assert.equal(balance(slot), 2)
})

test('parts | synchronous nested flush cannot preempt a running journal step', () => {
  const db = memory()
  const slot = seed(db)
  let nested = false
  slot.defer('coins', () => {
    if (!nested) {
      nested = true
      slot.set('extra', 42)
      assert.throws(() => slot.flush(), /progress/)
    }
    return 98
  })
  assert.equal(slot.flush(), false)
  assert(slot.dirty)
  assert(slot.flush())
  assert.equal(open(db).read().value.get('extra'), 42)
})

test('parts | identical edits skip page-key work, keep later edits and verify the base after suppliers', async () => {
  const db = memory()
  let keys = 0
  const { createStorage } = runtime('web', {
    encodeURIComponent(name) {
      keys++
      return encodeURIComponent(name)
    },
  })('storage')
  const slot = createStorage('g', db).partitioned('s', schema)
  for (let i = 0; i < 512; i++) slot.set(String(i), i)
  slot.flush()
  assert(keys > 0)
  keys = 0
  slot.set('1', 1)
  slot.remove('absent')
  slot.defer('2', () => {
    slot.set('2', 42)
    return 2
  })
  assert(!(await slot.flushAsync(pause)))
  assert.equal(keys, 0)
  assert(slot.dirty)
  assert(slot.flush())
  assert.equal(keys, 2) // The new generation and the retired generation of this page only.
  assert.equal(open(db).read().value.get('2'), 42)
  slot.defer('1', () => {
    const other = open(db)
    other.set('1', 100)
    other.flush()
    return 1
  })
  assert.throws(() => slot.flush(), /changed/)
  assert(slot.dirty)
  assert.equal(open(db).read().value.get('1'), 100)
})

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
    const latest = await (await openPagedInventory('game')).readAsync()
    assert.equal(latest.value.get('revision'), 3)
    assert.deepEqual(latest.value.get('bag/1'), [[101, 0]])
    assert.equal(old.read().value.revision, 2)
    for (const [k, v] of prior) assert.equal(db.get(k), v)
  })
