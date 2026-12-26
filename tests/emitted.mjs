import vm from 'node:vm'
import assert from 'node:assert/strict'

// Run the real Creator transform. TypeScript-only tests don't exercise loose iterable spread.
export function checkEmittedCore(zip) {
  const modules = new Map()
  const System = {
    register(id, deps, factory) {
      if (Array.isArray(id)) deps(() => {}, {}).execute()
      else modules.set(id, { deps, factory })
    },
  }
  const context = vm.createContext({ System })
  for (const file of ['src/chunks/bundle.js', 'assets/main/index.js'])
    vm.runInContext(Buffer.from(zip[file]).toString(), context, { filename: file })
  const cache = new Map([['cc', { cclegacy: { _RF: { push() {}, pop() {} } } }]])
  function load(id) {
    if (cache.has(id)) return cache.get(id)
    const { factory, deps } = modules.get(id)
    const exports = {}
    cache.set(id, exports)
    const instance = factory((name, value) => {
      if (typeof name === 'string') return (exports[name] = value)
      return Object.assign(exports, name)
    })
    deps.forEach((spec, i) => {
      const dep = load(spec.startsWith('.') ? new URL(spec, id).href : spec)
      instance.setters[i]?.(dep)
    })
    instance.execute()
    return exports
  }
  const core = Array.from(modules).find(([, { factory }]) => /createScope:/.test(String(factory)))
  assert(core, 'Missing core exports')
  const { createScope, createEvents } = load(core[0])
  const scope = createScope(),
    events = createEvents(),
    results = []
  const off = events.on('tick', (n) => results.push(n))
  scope.own(off)
  scope.own(() => results.push(3))
  scope.own(() => results.push(2))
  events.emit('tick', 1)
  assert.equal(scope.dispose().length, 0)
  events.emit('tick', 4)
  const current = events.on('tick', (n) => results.push(n))
  off()
  events.emit('tick', 5)
  current()
  assert.deepEqual(results, [1, 2, 3, 5])
  console.log('Emitted events and cleanup OK')
}
