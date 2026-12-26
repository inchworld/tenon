import { game, Game } from 'cc'
import { subscribe } from './driver'
import type { Release } from '../core/index'
/** Delivers initial foreground state, then changes. */
export function onForeground(listener: (visible: boolean) => void): Release {
  let last: boolean | undefined
  const off = subscribe((value: boolean) => {
    if (last !== value) {
      last = value
      listener(value)
    }
  })
  return () => {
    if (last !== undefined) {
      last = undefined
      off()
    }
  }
}

/** Follow Creator pause/resume events. No synthetic initial event. */
export function onGameVisibility(listener: (shown: boolean) => void): Release {
  const show = () => listener(true),
    hide = () => listener(false)
  game.on(Game.EVENT_SHOW, show)
  game.on(Game.EVENT_HIDE, hide)
  return () => {
    game.off(Game.EVENT_SHOW, show)
    game.off(Game.EVENT_HIDE, hide)
  }
}
