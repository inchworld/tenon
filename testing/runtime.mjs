import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { hash, fail } from '../tools/files.mjs'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultCc = { _decorator: { ccclass: () => (type) => type }, Component: class {} }
export const hostTarget = Symbol('Tenon fake host target')

function exists(file) {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * Load the game's synced Tenon modules (and game TypeScript files) in Node for behavioral tests.
 * Defaults to the game at root/process.cwd(): `use('ads')` loads assets/tenon/ads/index.ts,
 * `use('tenon-api')` loads assets/tenon-api.ts, and `use('./assets/revive.ts')` or
 * `use('./revive.ts')` (under assets/) loads a game script with its relative imports resolved.
 * Missing synced files throw instead of falling back to package sources.
 * Pass source: 'package' to load the package's own modules and target drivers.
 * Host globals (wx, tt, location, navigator, ...) are injected through env (see createHost).
 */
export function loadTenon(options = {}) {
  const root = path.resolve(options.root ?? process.cwd())
  const targets = ['web', 'wechat', 'douyin']
  if (options.target !== undefined && !targets.includes(options.target))
    throw Error('Expected web, wechat or douyin target')
  if (options.preview !== undefined && typeof options.preview !== 'boolean')
    throw Error('Expected boolean preview')
  if (options.source !== undefined && options.source !== 'game' && options.source !== 'package')
    throw Error("Expected source 'game' or 'package'")
  const packageMode = options.source === 'package'
  let manifest
  const mode = (target, preview) => target + (preview ? ' --preview' : '')
  const requested = mode(options.target ?? 'web', options.preview)
  if (!packageMode) {
    const file = path.join(root, '.tenon', 'manifest.json')
    if (exists(path.join(root, '.tenon', 'pending.json')))
      fail(
        'Interrupted Tenon sync. Run: tenon sync ' + requested,
        'E_INTERRUPTED',
        'Run: tenon sync ' + requested,
      )
    try {
      manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (
        !targets.includes(manifest.target) ||
        (manifest.preview !== undefined && typeof manifest.preview !== 'boolean') ||
        !manifest.files ||
        typeof manifest.files !== 'object' ||
        Array.isArray(manifest.files) ||
        !manifest.entry
      )
        throw Error('Invalid sync manifest')
    } catch {
      fail(
        'Missing or invalid ' + file + '. Run: tenon sync ' + requested,
        'E_MANIFEST',
        'Run: tenon sync ' + requested,
      )
    }
  }
  const target = options.target ?? manifest?.target ?? 'web'
  const preview = options.preview ?? manifest?.preview ?? false
  const sync = 'Run: tenon sync ' + mode(target, preview)
  if (manifest && (manifest.target !== target || !!manifest.preview !== preview))
    fail(
      'Synced ' +
        mode(manifest.target, manifest.preview) +
        ', requested ' +
        mode(target, preview) +
        '. ' +
        sync,
      'E_SYNC_MODE',
      sync,
    )
  if (options.env?.[hostTarget] && options.env[hostTarget] !== target)
    fail(
      'The ' +
        options.env[hostTarget] +
        ' fake host does not match ' +
        target +
        '. Use createHost("' +
        target +
        '").',
      'E_HOST_TARGET',
      'Pass the env returned by createHost("' + target + '").',
    )
  if (manifest) {
    const entry = path.join(root, 'assets', 'tenon-api.ts')
    if (!exists(entry) || hash(fs.readFileSync(entry)) !== manifest.entry)
      fail('Game entry changed since sync. ' + sync, 'E_MANIFEST', sync)
  }
  const env = { ...(options.env ?? {}) }
  if (!env.cc) env.cc = defaultCc
  const cache = new Map()

  function diskFor(file) {
    if (!packageMode) return path.join(root, file + '.ts')
    const driver = /^modules\/([a-z][a-z0-9-]*)\/driver$/.exec(file)
    if (driver) return path.join(packageRoot, 'adapters', target, driver[1], 'driver.ts')
    if (preview && file === 'modules/environment/mode')
      return path.join(packageRoot, 'modules/environment/preview.ts')
    if (preview && file === 'modules/preview/index')
      return path.join(packageRoot, 'modules/preview/preview.ts')
    return path.join(packageRoot, file + '.ts')
  }

  function loadModule(file) {
    if (file === 'cc') return env.cc
    if (cache.has(file)) return cache.get(file)
    const disk = diskFor(file)
    if (!exists(disk))
      throw Error(
        'Missing Tenon source ' +
          disk +
          '. ' +
          (packageMode ? 'Check the module name and installed package.' : sync),
      )
    const bytes = fs.readFileSync(disk)
    if (manifest && (file === 'assets/tenon-api' || file.startsWith('assets/tenon/'))) {
      const expected =
        file === 'assets/tenon-api'
          ? manifest.entry
          : manifest.files[file.slice('assets/tenon/'.length) + '.ts']
      if (hash(bytes) !== expected)
        fail(disk + ' differs from the sync manifest. Check manual edits. ' + sync, 'E_OUTPUT_CHANGED', sync)
    }
    const { outputText } = ts.transpileModule(bytes.toString('utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    })
    const names = Object.keys(env).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name))
    const require = (spec) => {
      if (!spec.startsWith('.')) return loadModule(spec)
      return loadModule(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)))
    }
    const exports = {}
    cache.set(file, exports)
    try {
      Function(
        'require',
        'exports',
        ...names,
        outputText,
      )(require, exports, ...names.map((name) => env[name]))
    } catch (error) {
      cache.delete(file)
      throw error
    }
    return exports
  }

  function logical(name) {
    const clean = name.replaceAll('\\', '/').replace(/\.ts$/, '')
    if (packageMode) {
      if (clean.startsWith('./')) return path.posix.normalize(clean.slice(2))
      if (clean.startsWith('modules/')) return /\/index$/.test(clean) ? clean : clean + '/index'
      return 'modules/' + clean + (/\/index$/.test(clean) ? '' : '/index')
    }
    if (clean === 'tenon-api') return 'assets/tenon-api'
    if (clean.startsWith('./') || clean.startsWith('../') || clean.startsWith('assets/')) {
      const rel = path.posix.normalize(clean).replace(/^\.\//, '')
      if (rel.startsWith('assets/')) return rel
      return exists(path.join(root, rel + '.ts')) ? rel : 'assets/' + rel
    }
    return 'assets/tenon/' + clean + (/\/index$/.test(clean) ? '' : '/index')
  }

  function use(name) {
    return loadModule(logical(name))
  }
  use.root = packageMode ? packageRoot : root
  use.packageRoot = packageRoot
  use.target = target
  use.preview = preview
  use.source = packageMode ? 'package' : 'game'
  return use
}

/** In-memory Store: same contract as rawStore / createStorage drivers. */
export function memoryStore(initial) {
  const map = new Map(initial ? Object.entries(initial) : [])
  return {
    map,
    get: (key) => map.get(key) ?? null,
    set: (key, value) => map.set(key, value),
    remove: (key) => map.delete(key),
  }
}

/** Controllable Clock: after() registers a callback and returns its canceller. */
export function createClock() {
  const tasks = new Set()
  let now = 0
  function deadline(ms) {
    if (!Number.isFinite(ms) || ms < 0 || !Number.isFinite(now + ms))
      throw RangeError('Expected a finite non-negative delay')
    return now + ms
  }
  function advance(ms) {
    const end = deadline(ms)
    for (let count = 0; ; count++) {
      let next
      for (const task of tasks) if (task.due <= end && (!next || task.due < next.due)) next = task
      if (!next) break
      if (count >= 10000) throw Error('Clock callback limit exceeded. Check for a repeating timer.')
      tasks.delete(next)
      now = next.due
      next.run()
    }
    now = Math.max(now, end)
  }
  return {
    tasks,
    now: () => now,
    after(ms, run) {
      const task = { ms, due: deadline(ms), run }
      tasks.add(task)
      return () => tasks.delete(task)
    },
    /** Advance through the latest deadline currently pending. */
    run() {
      let end = now
      for (const task of tasks) end = Math.max(end, task.due)
      advance(end - now)
    },
    advance,
    /** Only the pending count. */
    get size() {
      return tasks.size
    },
  }
}

/** Deferred promise helper for controlling async ordering in tests. */
export function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** Let queued microtasks and immediate callbacks settle. */
export const flush = () => new Promise((resolve) => setImmediate(resolve))
