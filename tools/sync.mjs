import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { api, graph, inspectGame } from './graph.mjs'
import { expect, read, json, digest, source, stat, list, walk, write, inventory, compare } from './files.mjs'

const root = 'assets/tenon',
  state = '.tenon',
  manifest = state + '/manifest.json',
  journal = state + '/pending.json'
const items = [root, root + '.meta', manifest]
const output = (key) => (key === '.meta' ? root + key : root + '/' + key)

export function shortId(uuid, keep = 5) {
  const hex = uuid.replaceAll('-', '')
  let result = hex.slice(0, keep)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  for (let i = keep; i < hex.length; i += 3) {
    const n = parseInt(hex.slice(i, i + 3), 16)
    result += alphabet[n >> 6] + alphabet[n & 63]
  }
  return result
}
function referenceFields(data) {
  // Decode only Creator field and UUID characters. Keep quotes and doubled
  // backslashes escaped so a JSON fragment inside a text value stays text.
  if (data.includes('\\'))
    data = data.replace(/\\(?:\\|\/|u([\da-fA-F]{4}))/g, (raw, hex) => {
      const char = hex ? String.fromCharCode(parseInt(hex, 16)) : raw[1]
      return /[\w+/-]/.test(char) ? char : raw
    })
  return data.matchAll(/"__(?:type|uuid)__"\s*:\s*"([^"\\]+)"/g)
}
function validate({ files, exported, scriptMetas }, previous) {
  const ids = new Map(),
    removed = new Map(),
    serialized = []
  function remember(map, uuid, key) {
    if (ids.has(uuid.toLowerCase())) return
    for (const id of [uuid, shortId(uuid), shortId(uuid, 2)]) map.set(id, key)
  }
  function meta(file) {
    const data = json(file)
    expect(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.uuid), file + ': invalid UUID')
    for (const value of [data, ...Object.values(data.subMetas ?? {})]) {
      const id = value.uuid?.toLowerCase()
      expect(id && !ids.has(id), file + ': UUID conflict ' + id + ' with ' + ids.get(id))
      ids.set(id, file)
    }
    return data.uuid
  }
  for (const [key, file] of files) {
    if (!key.endsWith('.meta')) continue
    const id = meta(file)
    if (previous[key]) expect(json(output(key)).uuid === id, key + ': UUID changed, restore old metadata')
  }
  for (const key of Object.keys(previous)) {
    if (!key.endsWith('.meta') || files.has(key)) continue
    remember(removed, json(output(key)).uuid, key)
  }
  walk(
    'assets',
    (file, rel, folder) => {
      if (folder) return
      if (file.endsWith('.meta')) meta(file)
      if (/\.(scene|prefab|anim|asset|json)$/.test(file)) serialized.push(file)
      if (file !== api && /\.[cm]?[jt]sx?$/.test(file)) inspectGame(file, exported)
    },
    (rel) => rel === 'tenon' || rel === 'tenon.meta',
  )
  if (!serialized.length) return
  // Clean checkouts have no manifest. Match Creator reference fields against the
  // installed scripts, including components used only by a scene or prefab.
  const missing = new Map()
  for (const [key, file] of scriptMetas()) if (!files.has(key)) remember(missing, json(file).uuid, key)
  if (!removed.size && !missing.size) return
  for (const file of serialized) {
    const data = read(file)
    function referenced(key) {
      throw Error(file + ' still references ' + key + '; retain its export in ' + api)
    }
    // Preserve the broader removal check for previously generated resources.
    for (const [id, key] of removed) if (data.includes(id)) referenced(key)
    for (const [, id] of referenceFields(data)) {
      const key = removed.get(id) ?? missing.get(id)
      if (key) referenced(key)
    }
  }
}
function verify(old) {
  const actual = inventory(root)
  if (stat(root + '.meta')) actual['.meta'] = digest(root + '.meta')
  expect(
    !!stat(root) === !!old['.meta'],
    root + ': unmanaged or missing directory. Restore or move it before sync',
  )
  compare(old, actual, root)
}
// A journal references a private transaction directory. Move partial output aside
// before restoring previous files. A second interruption can repeat this safely.
function recover() {
  if (!stat(journal)) return
  const { dir, had } = json(journal)
  expect(
    /^\.tenon\/txn-[0-9a-f-]{36}$/.test(dir) && stat(dir)?.isDirectory(),
    journal + ': invalid transaction',
  )
  for (const [i, dest] of items.entries()) {
    const saved = dir + '/old' + i
    if (stat(saved) || !had[i]) {
      if (stat(dest)) fs.renameSync(dest, dir + '/partial' + i)
      if (stat(saved)) fs.renameSync(saved, dest)
    }
  }
  fs.unlinkSync(journal)
}
function replace(files, plan) {
  const dir = state + '/txn-' + randomUUID()
  fs.mkdirSync(dir)
  const staged = (i) => dir + '/new' + i
  try {
    for (const [key, src] of files) {
      const dest = key === '.meta' ? staged(1) : staged(0) + '/' + key
      write(dest, fs.readFileSync(src))
      expect(digest(dest) === plan.files[key], src + ': changed while staging')
    }
    write(staged(2), JSON.stringify(plan, null, 2) + '\n')
    const had = items.map((file) => !!stat(file))
    write(dir + '/journal', JSON.stringify({ dir, had }))
    fs.renameSync(dir + '/journal', journal)
    for (const [i, dest] of items.entries()) {
      if (had[i]) fs.renameSync(dest, dir + '/old' + i)
      if (stat(staged(i))) fs.renameSync(staged(i), dest)
    }
    verify(plan.files)
    fs.unlinkSync(journal)
  } catch (e) {
    recover()
    throw e
  }
  fs.rmSync(dir, { recursive: true })
}
export function run(target, sync = false, preview = false) {
  expect(['web', 'wechat', 'douyin'].includes(target), 'Expected web, wechat or douyin')
  expect(stat('assets')?.isDirectory() && stat(api)?.isFile(), 'Create ' + api + ' first')
  for (const name of list('assets'))
    if (['tenon', 'tenon.meta', 'tenon-api.ts'].includes(name.toLowerCase()))
      expect(name === name.toLowerCase(), 'assets/' + name + ': case conflict')
  stat(state)
  if (sync) recover()
  else expect(!stat(journal), 'Interrupted replacement. Run sync ' + target)
  const commit = source()
  const last = stat(manifest) ? json(manifest) : null
  const previous = last?.files ?? {}
  verify(previous)
  const selection = graph(target, preview)
  validate(selection, previous)
  const { files } = selection
  const hashes = Object.create(null)
  for (const [key, file] of files) {
    hashes[key] = digest(file)
    if (key.endsWith('.meta') && key !== '.meta' && !files.has(key.slice(0, -5)))
      hashes[key.slice(0, -5)] = 'dir'
  }
  const plan = { commit, target, ...(preview ? { preview: true } : {}), entry: digest(api), files: hashes }
  if (JSON.stringify(plan) !== JSON.stringify(last)) {
    if (!sync) {
      compare(hashes, previous, root)
      compare({ commit, target, entry: plan.entry }, last ?? {}, manifest)
      throw Error(manifest + ': unexpected record. Run sync ' + target)
    }
    fs.mkdirSync(state, { recursive: true })
    replace(files, plan)
  }
  return plan
}
