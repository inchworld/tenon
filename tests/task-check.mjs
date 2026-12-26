import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { deferred, memory } from './runtime.mjs'

// Run each compiled game in its own process, with only its host substituted.
const [id, out] = process.argv.slice(2)
const load = () => createRequire(import.meta.url)(out + '/Task.js')

async function revive() {
  const { rewardButton } = load()
  const pending = []
  const ads = {
    isSupported: () => true,
    showRewarded(placement) {
      assert.equal(placement, 'bonus')
      const request = deferred()
      pending.push(request)
      return request.promise
    },
  }
  let round = { eligible: true },
    grants = 0
  const click = rewardButton(
    ads,
    () => round,
    () => grants++,
  )
  async function play(status, during = () => {}) {
    const n = pending.length
    const first = click(),
      second = click()
    assert.equal(pending.length, n + 1)
    during()
    pending[n].resolve({ placement: 'bonus', requestId: String(n), status })
    assert.equal(await first, status)
    assert.equal(await second, 'busy')
  }
  await play('cancelled')
  await play('unavailable')
  await play('completed', () => {
    round = { eligible: true }
  })
  await play('completed', () => {
    round.eligible = false
  })
  assert.equal(grants, 0)
  round = { eligible: true }
  await play('completed')
  assert.equal(round.eligible, false)
  assert.equal(await click(), 'unavailable')
  assert.equal(pending.length, 5)
  assert.equal(grants, 1)
}

function migrate() {
  const db = memory()
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: db.get, setItem: db.set, removeItem: db.remove },
  })
  const { scoreSlot } = load()
  const slot = () => scoreSlot('game', 'old')
  const key = 'tenon:game:score'
  assert.equal(slot().read().found, false)
  db.set('old', 'false')
  assert.throws(() => slot().write({ best: 9 }))
  assert.deepEqual([...db.map], [['old', 'false']])
  db.set('old', '0')
  assert.deepEqual(slot().read().value, { best: 0 })
  assert.equal(db.get('old'), '0')
  db.set('old', '99')
  assert.deepEqual(slot().read().value, { best: 0 })
  db.set(key, JSON.stringify({ version: 1, value: 17 }))
  assert.deepEqual(slot().read().value, { best: 17 })
  assert.deepEqual(JSON.parse(db.get(key)), { version: 2, value: { best: 17 } })
  slot().write({ best: 21 })
  assert.deepEqual(slot().read().value, { best: 21 })
  db.set(key, '?')
  const recovered = slot().read()
  assert.equal(recovered.recovered, true)
  assert.deepEqual(recovered.value, { best: 17 })
  for (const raw of ['?', '{"version":2,"value":{"best":-1}}', '{"version":3,"value":{"best":7}}']) {
    db.remove(key + ':backup')
    db.set(key, raw)
    assert.throws(() => slot().read())
    assert.throws(() => slot().write({ best: 1 }))
    assert.equal(db.get(key), raw)
  }
  const invalid = '{"version":1,"value":-1}'
  db.set(key, invalid)
  assert.throws(() => slot().write({ best: 42 }))
  assert.throws(() => slot().read())
  assert.equal(db.get(key), invalid)
}

async function rank() {
  const writes = [],
    lists = []
  globalThis.tt = {
    login: (o) => o.success(),
    setImRankData(o) {
      writes.push([o.zoneId, o.value])
      if (writes.length === 1) o.fail(Error('offline'))
      else o.success()
    },
    getImRankList(o) {
      lists.push([o.zoneId, o.relationType])
      o.success()
    },
  }
  const { seasonBoard } = load()
  const board = seasonBoard('spring', 10)
  await assert.rejects(board.finish(8), /offline/)
  assert.equal(await board.finish(5), true)
  await board.open()
  board.close()
  await board.open('all')
  assert.equal(await board.finish(10), false)
  assert.deepEqual(await Promise.all([board.finish(15), board.finish(13)]), [true, false])
  await seasonBoard('spring', 0).finish(2)
  await seasonBoard('summer', 0).finish(3)
  assert.equal(await board.finish(2147483647), true)
  assert.equal(await board.finish(2147483648), false)
  let login
  globalThis.tt.login = (o) => {
    login = o
  }
  const opening = board.open('friend')
  board.close()
  login.success()
  await opening
  assert.deepEqual(lists, [
    ['spring', 'friend'],
    ['spring', 'all'],
  ])
  assert.deepEqual(writes, [
    ['spring', '10'],
    ['spring', '10'],
    ['spring', '15'],
    ['spring', '2'],
    ['summer', '3'],
    ['spring', '2147483646'],
  ])
}

await { revive, migrate, rank }[id]()
console.log(id + ' passed')
