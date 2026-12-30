/**
 * @summary 订阅前后台切换并共享最近可见状态。
 * @keywords 后台 前台 暂停 恢复
 * @limit 新订阅立即收到当前状态；注销只移除自己的回调。
 * @example examples/start.ts
 * @verify 后台新建立即隐藏、重复解绑、热启动。
 */
import { game, Game } from 'cc'
import { subscribe } from './driver'
import { createScope, type Release } from '../core/index'

type Listener = (shown: boolean) => void
type Register = (notify: Listener, own: (off: Release) => void) => void

// Install and remove each hook independently. Native callbacks may already be queued.
function listen(register: Register, listener: Listener): Release {
  const scope = createScope()
  try {
    register((shown) => {
      if (!scope.disposed) listener(shown)
    }, scope.own)
  } catch (error) {
    scope.dispose()
    throw error
  }
  return () => {
    const errors = scope.dispose()
    if (errors.length) throw errors[0]
  }
}

function connect() {
  const listeners = new Set<Listener>()
  let visible = true
  const off = listen(subscribe, (shown) => {
    if (shown === visible) return
    visible = shown
    // A broken observer must not prevent another service from flushing on hide.
    const errors = []
    for (const fn of Array.from(listeners)) {
      if (shown !== visible) break
      if (!listeners.has(fn)) continue
      try {
        fn(shown)
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw errors[0]
  })
  return {
    listeners,
    off,
    get visible() {
      return visible
    },
  }
}
let current: ReturnType<typeof connect> | undefined

/** Replay the observed visibility while at least one subscriber remains. */
export function onForeground(listener: Listener): Release {
  const connection = (current ??= connect())
  // A nested hide/show can return to the last state before this listener runs.
  let previous: boolean | undefined
  const entry: Listener = (shown) => {
    if (previous === shown) return
    previous = shown
    listener(shown)
  }
  connection.listeners.add(entry)
  function release() {
    if (!connection.listeners.delete(entry) || connection.listeners.size) return
    current = undefined
    connection.off()
  }
  try {
    entry(connection.visible)
  } catch (error) {
    release()
    throw error
  }
  return release
}

/** Follow Creator pause/resume events. No synthetic initial event. */
export function onGameVisibility(listener: Listener): Release {
  return listen((notify, own) => {
    const show = () => notify(true),
      hide = () => notify(false)
    own(() => game.off(Game.EVENT_SHOW, show))
    game.on(Game.EVENT_SHOW, show)
    own(() => game.off(Game.EVENT_HIDE, hide))
    game.on(Game.EVENT_HIDE, hide)
  }, listener)
}
