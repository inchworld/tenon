import type { Snapshot, Store } from './index'

/** Each part is a JSON value. A migration may rename, merge or drop parts. */
export interface PartitionSchema<T> {
  version: number
  valid(value: unknown, name: string): value is T
  migrate?: Record<number, (parts: ReadonlyMap<string, unknown>) => ReadonlyMap<string, unknown>>
}

type Ref = [name: string, generation: number, checksum: number]
type Head = { version: number; revision: number; refs: Ref[] }
type Source = {
  side: number
  head: Head
  pages: Map<string, string>
  recovered: boolean
  damaged: Set<string>
}
type Checked = { heads: (Head | undefined)[]; source: Source | undefined }
type Change = { raw: string | null } | { supply: () => unknown }
const batchChars = 131072

const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const pageKey = (side: number, [name, generation]: Ref) =>
  'p' + side + ':' + generation + ':' + encodeURIComponent(name)

// Detect accidental damage, including valid JSON with a changed number.
function checksum(text: string) {
  let h = 2166136261
  // Process two UTF-16 code units per loop on cold reads. Preserve the original
  // order and multiplication after each unit, including an odd final unit.
  let i = 0
  for (; i + 1 < text.length; i += 2) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
    h = Math.imul(h ^ text.charCodeAt(i + 1), 16777619)
  }
  if (i < text.length) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}
function pack(version: number, value: unknown) {
  const body = JSON.stringify(value)
  return JSON.stringify({ version, body, check: checksum(version + ':' + body) })
}
function unpack(raw: string | null, version: number) {
  if (!raw) return
  let row
  try {
    row = JSON.parse(raw)
  } catch {
    return
  }
  if (!positive(row?.version)) return
  if (row.version > version) throw Error('future version ' + row.version)
  if (typeof row.body !== 'string' || row.check !== checksum(row.version + ':' + row.body)) return
  return { version: Number(row.version), data: JSON.parse(row.body) }
}
function manifest(raw: string | null, version: number): Head | undefined {
  const row = unpack(raw, version)
  if (!row || !positive(row.data?.revision) || !Array.isArray(row.data.refs)) return
  const { revision, refs } = row.data
  const names = new Set<string>()
  for (const ref of refs) {
    if (!Array.isArray(ref) || ref.length !== 3) return
    const [name, generation, hash] = ref
    if (
      typeof name !== 'string' ||
      !name ||
      names.has(name) ||
      !positive(generation) ||
      generation > revision ||
      hash >>> 0 !== hash
    )
      return
    names.add(name)
  }
  return { version: row.version, revision, refs }
}

/** Single writer. Each head owns a separate bank of immutable pages. Only a verified
 * manifest publishes a batch. The journal tracks both abandoned and retired keys. */
export function openPartitions<T>(
  prefix: string,
  store: Store,
  schema: PartitionSchema<T>,
  nextFrame: () => Promise<void>,
) {
  const { version } = schema
  if (!positive(version)) throw Error('Invalid version')
  const get = (key: string) => store.get(prefix + key)
  function write(key: string, raw: string) {
    store.set(prefix + key, raw)
    if (get(key) !== raw) throw Error(prefix + key + ': write verification failed')
  }
  const inspect = () => [get('0'), get('1'), get('pending')]
  const same = (a: (string | null)[], b: (string | null)[]) => a.every((v, i) => v === b[i])
  const changes = new Map<string, Change>()
  let cached: (ReturnType<typeof load> & { invalid?: boolean }) | undefined
  let scanRevision = 0
  let migrationPending = false
  let running: symbol | undefined
  let stepping = false
  let conflicted = false
  // A pending patch belongs to the exact committed snapshot it was based on.
  // Keep that identity even while the page cache is discarded during a write.
  type Base = { records: (string | null)[]; selected: string | null; mirror?: string }
  let base: Base | undefined
  let expectedJournal: string | undefined
  let publishing: (Base & { finish: () => void }) | undefined

  function encode(name: string, value: unknown) {
    const raw = JSON.stringify(value)
    if (raw === undefined || !schema.valid(JSON.parse(raw), name))
      throw Error(prefix + name + ': invalid value')
    return raw
  }

  // Both readers verify the same pages and mirrors. Only an exact match to the
  // bytes already checked under these manifests can skip the checksum loop.
  function* scan(records: (string | null)[], decoded?: Map<string, T>, previous?: Checked) {
    let chars = 0,
      count = 0
    function full(limit = 32) {
      if (chars < batchChars && count < limit) return false
      chars = count = 0
      return true
    }
    // checkedRecords verified both raw heads. Copy the pair so a later commit
    // cannot replace a head underneath a suspended scan.
    let heads = previous?.heads.slice()
    if (!heads) {
      const first = manifest(records[0], version)
      heads = [first, records[0] === records[1] ? first : manifest(records[1], version)]
    }
    const log = unpack(records[2], version)?.data
    const garbage =
      Array.isArray(log) && log.every((k) => typeof k === 'string' && /^p[01]:[1-9][0-9]*:/.test(k))
        ? (log as string[])
        : undefined
    const order = (heads[1]?.revision ?? 0) > (heads[0]?.revision ?? 0) ? [1, 0] : [0, 1]
    let source: Source | undefined
    for (const side of order) {
      const head = heads[side]
      if (!head) continue
      decoded?.clear()
      const pages = new Map<string, string>()
      const damaged = new Set<string>()
      const other = 1 - side
      const known = previous?.source?.side === side ? previous.source.pages : undefined
      // Each suspension rereads both manifests. Amortize that cost on tiny pages,
      // keeping the character budget and the smaller batches for migrations.
      const limit = head.version === version ? 128 : 32
      let mirrors: Map<string, Ref> | undefined
      for (const ref of head.refs) {
        if (full(limit)) yield
        count++
        let raw = get(pageKey(side, ref))
        if (raw === null || (known?.get(ref[0]) !== raw && checksum(raw) !== ref[2])) {
          // A mirror can only substitute for the very same immutable generation.
          mirrors ??= new Map(heads[other]?.refs.map((r) => [r[0], r]))
          const mirror = mirrors.get(ref[0])
          if (!mirror || mirror[1] !== ref[1] || mirror[2] !== ref[2]) break
          raw = get(pageKey(other, mirror))
          if (raw === null || checksum(raw) !== ref[2]) break
          damaged.add(ref[0])
        }
        chars += raw.length
        if (head.version === version) {
          const value = JSON.parse(raw)
          if (!schema.valid(value, ref[0])) break
          decoded?.set(ref[0], value)
        }
        pages.set(ref[0], raw)
      }
      if (pages.size !== head.refs.length) continue
      const recovered = damaged.size > 0 || side !== order[0] || !heads[other]
      source = { head, side, pages, recovered, damaged }
      break
    }
    if (!source && (records[0] !== null || records[1] !== null)) throw Error(prefix + 'corrupt save')
    if (!source && records[2] !== null && !garbage) throw Error(prefix + 'corrupt journal')
    const migrating = !!source && source.head.version !== version
    const pages = source && !migrating ? source.pages : new Map<string, string>()
    if (source && migrating) {
      const input = new Map<string, T>()
      for (const [name, raw] of Array.from(source.pages)) {
        if (full()) yield
        count++
        chars += raw.length
        input.set(name, JSON.parse(raw))
      }
      let data: ReadonlyMap<string, unknown> = input
      for (let v = source.head.version; v < version; v++) {
        const step = schema.migrate?.[v]
        if (!step) throw Error(prefix + 'missing migration from ' + v)
        data = step(data)
      }
      for (const [name, value] of Array.from(data)) {
        if (full()) yield
        if (typeof name !== 'string' || !name) throw Error('Missing part name')
        const raw = encode(name, value)
        pages.set(name, raw)
        decoded?.set(name, JSON.parse(raw))
        count++
        chars += raw.length
      }
    }
    return { records, heads, source, pages, migrating, garbage }
  }
  function load(records: (string | null)[], decoded?: Map<string, T>, previous?: Checked) {
    const steps = scan(records, decoded, previous)
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
  }
  function checkedRecords() {
    const records = inspect()
    if (conflicted) throw Error(prefix + 'save changed, reopen before retry')
    if (cached && !same(cached.records, records)) {
      if (changes.size) throw Error(prefix + 'save changed, reopen before retry')
      cached = undefined
    }
    return records
  }
  function identity(state: ReturnType<typeof load>): Base {
    const { records, source } = state
    return { records, selected: source ? records[source.side] : null }
  }
  function verifyBase({ records, selected }: Base) {
    if (publishing && same(publishing.records, records) && selected === publishing.selected) return publishing
    if (
      base &&
      (selected !== base.selected ||
        records[0] !== base.records[0] ||
        (records[1] !== base.records[1] && records[1] !== base.mirror) ||
        (records[2] !== base.records[2] && records[2] !== expectedJournal))
    ) {
      conflicted = true
      throw Error(prefix + 'save changed, reopen before retry')
    }
  }
  function remember(state: ReturnType<typeof load>) {
    const next = identity(state)
    // Setting the head may have succeeded despite a failed readback.
    verifyBase(next)?.finish()
    publishing = undefined
    expectedJournal = undefined
    cached = state
    migrationPending = state.migrating
    base = changes.size || migrationPending ? next : undefined
    return state
  }
  function current(decoded?: Map<string, T>) {
    const records = checkedRecords()
    if (!cached || decoded || cached.invalid) {
      scanRevision++
      // Keep the original manifests for conflict checks even if a page is unreadable.
      if (cached) cached.invalid = true
      return remember(load(records, decoded, cached))
    }
    return cached
  }
  function stage(name: string, change: Change) {
    if (typeof name !== 'string' || !name) throw Error('Missing part name')
    if (conflicted) throw Error(prefix + 'save changed, reopen before retry')
    if (!base) base = identity(current())
    changes.set(name, change)
  }
  function collect(heads: (Head | undefined)[], keys: string[]) {
    const live = new Set<string>()
    heads.forEach((head, i) => head?.refs.forEach((ref) => live.add(pageKey(i, ref))))
    for (const key of keys) if (!live.has(key)) store.remove(prefix + key)
    store.remove(prefix + 'pending')
  }
  function* commit(token: symbol) {
    const state = current()
    const { source, heads, records } = state
    const expected = records.slice()
    function check() {
      if (token !== running) throw Error(prefix + 'save changed during write')
      if (conflicted || schema.version !== version || !same(expected, inspect())) {
        conflicted = true
        throw Error(prefix + 'save changed during write')
      }
    }
    check()
    if (records[2] !== null) {
      if (!state.garbage) throw Error(prefix + 'corrupt journal')
      // A thrown remove may still have cleared the journal. Accept either outcome.
      cached = undefined
      expectedJournal = records[2]
      expected[2] = records[2] = null
      collect(heads, state.garbage)
      expectedJournal = undefined
      cached = state
    }
    if (!changes.size && !state.migrating && !source?.recovered) return false
    base ??= identity(state)
    if (source?.damaged.size) {
      // Restore the exact damaged bytes before retiring their only intact mirror.
      for (const ref of source.head.refs)
        if (source.damaged.has(ref[0])) write(pageKey(source.side, ref), source.pages.get(ref[0])!)
    }
    const batch = new Map(changes)
    // Copy the full page table only when this batch needs publication.
    let pages = !source || source.recovered || state.migrating ? new Map(state.pages) : undefined
    const finish = () =>
      batch.forEach((change, name) => {
        if (changes.get(name) === change) changes.delete(name)
      })

    // Lazy suppliers allow bulk saves to spread serialization over multiple frames.
    let work = 0
    for (const [name, change] of Array.from(batch)) {
      const raw = 'raw' in change ? change.raw : encode(name, change.supply())
      if ((state.pages.get(name) ?? null) !== raw) {
        pages ??= new Map(state.pages)
        if (raw === null) pages.delete(name)
        else pages.set(name, raw)
      }
      work += raw?.length ?? 0
      if (work >= batchChars) {
        yield
        check()
        work = 0
      }
    }
    const revision = Math.max(heads[0]?.revision ?? 0, heads[1]?.revision ?? 0) + 1
    if (!positive(revision)) throw Error('Invalid revision')
    if (!pages) {
      check()
      finish()
      if (!changes.size) base = undefined
      return false
    }
    const target = source ? 1 - source.side : 0
    const prior = new Map(source?.head.refs.map((ref) => [ref[0], ref]))
    const retired = new Map(heads[target]?.refs.map((ref) => [ref[0], ref]))
    const refs: Ref[] = []
    const writes = new Map<string, string>()
    for (const [name, raw] of Array.from(pages)) {
      const old = prior.get(name)
      const reuse = old && source?.pages.get(name) === raw
      const ref: Ref = reuse ? old : [name, revision, checksum(raw)]
      // A previous edit needs copying once before both banks have their own copy.
      // Compare name and generation before encoding storage keys.
      if (retired.get(name)?.[1] === ref[1]) retired.delete(name)
      else writes.set(pageKey(target, ref), raw)
      if (!source) writes.set(pageKey(1, ref), raw)
      refs.push(ref)
      if (!reuse) work += raw.length
      if (work >= batchChars) {
        yield
        check()
        work = 0
      }
    }
    check()
    const head = { version, revision, refs }
    const rawHead = pack(version, { revision, refs })
    const removed = Array.from(retired.values(), (ref) => pageKey(target, ref))
    const journal = pack(version, [...Array.from(writes.keys()), ...removed])
    cached = undefined
    expectedJournal = journal
    write('pending', journal)
    expected[2] = journal
    yield
    check()
    work = 0
    for (const [key, raw] of Array.from(writes)) {
      if (work >= batchChars) {
        yield
        check()
        work = 0
      }
      write(key, raw)
      work += raw.length
    }
    check()
    // No suspension between publication and cleanup. The previous head stays intact.
    expected[target] = rawHead
    publishing = { records: expected, selected: rawHead, finish }
    write(String(target), rawHead)
    publishing = undefined
    migrationPending = false
    heads[target] = head
    // The batch is now committed. Failed housekeeping is retryable and must
    // not tell a game to apply an already committed purchase a second time.
    finish()
    // Cleanup can throw after the operation took effect. Only the exact initial
    // mirror and this journal (or its removal) are valid for the next batch.
    expected[2] = null
    base = { records: expected, selected: rawHead, mirror: source ? undefined : rawHead }
    try {
      if (!source) {
        write('1', rawHead)
        expected[1] = rawHead
        heads[1] = head
      }
      // Only the target bank's unreferenced keys were retired. Reconstruct
      // the full live set only when recovering a journal after interruption.
      for (const key of removed) store.remove(prefix + key)
      store.remove(prefix + 'pending')
    } catch {
      return true
    } finally {
      if (!changes.size) base = undefined
    }
    expectedJournal = undefined
    cached = {
      records: expected,
      heads,
      source: { head, side: target, pages, recovered: false, damaged: new Set() },
      pages,
      migrating: false,
      garbage: [],
    }
    return true
  }
  function advance(steps: ReturnType<typeof commit>) {
    stepping = true
    try {
      return steps.next()
    } finally {
      stepping = false
    }
  }
  function snapshot(state: ReturnType<typeof load>, value: Map<string, T>): Snapshot<ReadonlyMap<string, T>> {
    if (running) verifyBase(identity(state))
    if (!state.source) return { found: false }
    return { found: true, value, recovered: state.source.recovered, interrupted: state.records[2] !== null }
  }
  return {
    read(): Snapshot<ReadonlyMap<string, T>> {
      const value = new Map<string, T>()
      return snapshot(running ? load(inspect(), value) : current(value), value)
    },
    /** Read committed pages in batches. Never publish a partial or superseded snapshot. */
    async readAsync(pause: () => Promise<void> = nextFrame): Promise<Snapshot<ReadonlyMap<string, T>>> {
      const records = running ? inspect() : checkedRecords()
      const value = new Map<string, T>()
      const ticket = ++scanRevision
      const original = cached
      const currentScan = () => ticket === scanRevision && !running && cached === original
      const steps = scan(records, value, running ? undefined : original)
      function check() {
        if (schema.version !== version || !same(records, inspect()))
          throw Error(prefix + 'save changed during read')
      }
      try {
        let step = steps.next()
        while (!step.done) {
          await pause()
          check()
          step = steps.next()
        }
        check()
        // A newer read may already have discovered damage or staged a migration.
        if (currentScan()) remember(step.value)
        return snapshot(step.value, value)
      } catch (error) {
        if (original && currentScan()) original.invalid = true
        throw error
      }
    },
    set(name: string, value: T) {
      stage(name, { raw: encode(name, value) })
    },
    /** Evaluated during a flush. Supply an immutable snapshot for a consistent batch. */
    defer(name: string, supply: () => T) {
      stage(name, { supply })
    },
    remove(name: string) {
      stage(name, { raw: null })
    },
    get dirty() {
      return changes.size > 0 || migrationPending
    },
    flush() {
      if (stepping) throw Error(prefix + 'save in progress')
      const token = (running = Symbol())
      try {
        const steps = commit(token)
        let step = advance(steps)
        while (!step.done) step = advance(steps)
        return step.value
      } finally {
        running = undefined
      }
    },
    async flushAsync(pause: () => Promise<void> = nextFrame) {
      if (running) throw Error(prefix + 'save in progress')
      const token = (running = Symbol())
      try {
        const steps = commit(token)
        let step = advance(steps)
        while (!step.done) {
          await pause()
          step = advance(steps)
        }
        return step.value
      } finally {
        if (running === token) running = undefined
      }
    },
  }
}
