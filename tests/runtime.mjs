import ts from 'typescript'
import path from 'node:path'
import { read, pkg } from '../tools/files.mjs'
// Execute the same relative layout as the CLI, injecting only engine/host objects.
export function runtime(target = 'web', env = {}, preview = false) {
  const cache = new Map()
  function load(file) {
    if (file === 'cc') return env.cc ?? { _decorator: { ccclass: () => (type) => type }, Component: class {} }
    if (cache.has(file)) return cache.get(file)
    const exports = {}
    cache.set(file, exports)
    let source = file.endsWith('/driver') ? file.replace('modules/', 'adapters/' + target + '/') : file
    if (preview && file === 'modules/environment/mode') source = 'modules/environment/preview'
    if (preview && file === 'modules/preview/index') source = 'modules/preview/preview'
    const { outputText } = ts.transpileModule(read(pkg + '/' + source + '.ts'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    })
    const require = (name) =>
      load(name.startsWith('.') ? path.posix.join(path.posix.dirname(file), name) : name)
    Function('require', 'exports', ...Object.keys(env), outputText)(require, exports, ...Object.values(env))
    return exports
  }
  return (name) => load(name.startsWith('examples/') ? name : 'modules/' + name + '/index')
}
export function memory() {
  const map = new Map()
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => map.set(k, v), remove: (k) => map.delete(k) }
}
export function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
export function clock() {
  const tasks = new Set()
  return {
    tasks,
    after(ms, fn) {
      tasks.add(fn)
      return () => tasks.delete(fn)
    },
    run() {
      for (const task of [...tasks]) task()
    },
  }
}
