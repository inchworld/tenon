import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const pkg = path.resolve(import.meta.dirname, '..')
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const digest = (file) => hash(fs.readFileSync(file))
export function read(p, digests) {
  const bytes = fs.readFileSync(p, digests ? null : 'utf8')
  if (digests) digests.set(p, hash(bytes))
  return bytes.toString('utf8').replace(/^\uFEFF/, '')
}
export function json(p, digests, code, fix) {
  try {
    return JSON.parse(read(p, digests))
  } catch (error) {
    if (!code) throw error
    fail(p + ': ' + error.message, code, fix)
  }
}
export const slash = (p) => p.replaceAll('\\', '/')
export function expect(ok, message, code, fix) {
  if (!ok) fail(message, code, fix)
}
export function fail(message, code, fix) {
  const error = Error(message)
  if (code) error.code = code
  if (fix) error.fix = typeof fix === 'function' ? fix() : fix
  throw error
}
export const caseFix = 'Use lowercase Tenon paths and rename files that differ only by case.'
export const targetFix = 'Choose one of web, wechat or douyin and retry with the same target.'
const lockFix =
  'Review package.json/package-lock.json for a pinned @inchworld/tenon tag or commit, then run npm ci and re-run sync.'
function checkType(p, item) {
  expect(
    item.isFile() || item.isDirectory(),
    p + ': symbolic link or special file, remove link first',
    'E_SYMLINK',
    'Remove the symbolic link and run the command again.',
  )
}
export function stat(p) {
  const item = fs.lstatSync(p, { throwIfNoEntry: false })
  if (item) checkType(p, item)
  return item
}
function entries(p) {
  const items = fs.readdirSync(p, { withFileTypes: true })
  const seen = new Set()
  for (const { name } of items) {
    const lower = name.toLowerCase()
    expect(!seen.has(lower), p + '/' + name + ': case conflict', 'E_CASE_CONFLICT', caseFix)
    seen.add(lower)
  }
  // Keep the original code-unit order, independent of the machine's locale.
  return items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}
export const list = (p) => entries(p).map((item) => item.name)
export function walk(dir, visit, skip = () => false, relative = '') {
  if (!stat(dir)) return
  for (const item of entries(dir)) {
    const { name } = item
    const rel = relative + name
    if (skip(rel)) continue
    const file = dir + '/' + name
    checkType(file, item)
    const folder = item.isDirectory()
    visit(file, rel, folder)
    if (folder) walk(file, visit, skip, rel + '/')
  }
}
export function inventory(dir) {
  const files = Object.create(null)
  walk(dir, (file, rel, folder) => {
    files[rel] = folder ? 'dir' : digest(file)
  })
  return files
}
export function compare(want, got, label) {
  for (const key of new Set([...Object.keys(want), ...Object.keys(got)]))
    expect(
      want[key] === got[key],
      label +
        '/' +
        key +
        ': expected ' +
        want[key] +
        ', actual ' +
        got[key] +
        '. Back up edits, restore inputs and sync or rebuild.',
      'E_OUTPUT_CHANGED',
      'Back up manual edits, restore the inputs and run sync or rebuild.',
    )
}
export function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}
export function source() {
  const id = '@inchworld/tenon'
  const locked = (file) => json(file, undefined, 'E_LOCK', lockFix)
  const spec = locked('package.json')?.dependencies?.[id]
  const lock = locked('package-lock.json')?.packages
  const key = 'node_modules/' + id
  const url = lock?.[key]?.resolved
  const [origin, rev] = String(spec).split('#')
  const [actual, commit] = String(url).split('#')
  const installed = locked('node_modules/.package-lock.json')?.packages?.[key]?.resolved
  // npm saves GitHub shorthand in package.json and an SSH URL in the lock,
  // even when the original install command used a git+https URL.
  const official = new Set([
    'github:inchworld/tenon',
    'git+https://github.com/inchworld/tenon.git',
    'git+ssh://git@github.com/inchworld/tenon.git',
  ])
  expect(
    /^git\+(https|ssh|file):/.test(actual) &&
      rev &&
      !['main', 'master', 'HEAD'].includes(rev) &&
      lock?.['']?.dependencies?.[id] === spec &&
      (origin === actual || (official.has(origin) && official.has(actual))) &&
      /^[\da-f]{40}$/.test(commit) &&
      (!/^[\da-f]{7,40}$/.test(rev) || commit.startsWith(rev)) &&
      url === installed &&
      path.resolve(key) === pkg &&
      json(pkg + '/package.json').name === id,
    'package-lock.json: expected pinned Git dependency ' +
      spec +
      '; resolved ' +
      url +
      ', installed ' +
      installed +
      '. Review lock and run npm ci',
    'E_LOCK',
    lockFix,
  )
  return commit
}
