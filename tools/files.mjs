import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const pkg = path.resolve(import.meta.dirname, '..')
export const read = (p) => fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')
export const json = (p) => JSON.parse(read(p))
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const digest = (file) => hash(fs.readFileSync(file))
export const slash = (p) => p.replaceAll('\\', '/')
export function expect(ok, message) {
  if (!ok) throw Error(message)
}
export function stat(p) {
  const s = fs.lstatSync(p, { throwIfNoEntry: false })
  expect(!s || s.isFile() || s.isDirectory(), p + ': symbolic link or special file, remove link first')
  return s
}
export function list(p) {
  const names = fs.readdirSync(p).sort()
  const seen = new Set()
  for (const name of names) {
    const lower = name.toLowerCase()
    expect(!seen.has(lower), p + '/' + name + ': case conflict')
    seen.add(lower)
  }
  return names
}
export function walk(dir, visit, skip = () => false, relative = '') {
  if (!stat(dir)) return
  for (const name of list(dir)) {
    const rel = relative + name
    if (skip(rel)) continue
    const file = dir + '/' + name
    const folder = stat(file).isDirectory()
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
    )
}
export function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}
export function source() {
  const id = '@inchworld/tenon'
  const spec = json('package.json').dependencies?.[id]
  const lock = json('package-lock.json').packages
  const key = 'node_modules/' + id
  const url = lock?.[key]?.resolved
  const [origin, rev] = String(spec).split('#')
  const [actual, commit] = String(url).split('#')
  const installed = json('node_modules/.package-lock.json').packages?.[key]?.resolved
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
  )
  return commit
}
