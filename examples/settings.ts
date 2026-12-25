import { createStorage } from '../modules/storage/index'
import { createAudio, type Volumes } from '../modules/audio/index'

export function settings(
  gameId: string,
  music: Parameters<typeof createAudio>[0],
  effects: Parameters<typeof createAudio>[1],
) {
  const slot = createStorage(gameId).slot('audio', {
    version: 1,
    valid(v): v is Volumes {
      const s = v as Volumes
      return (
        typeof s?.muted === 'boolean' &&
        [s.music, s.effects].every((n) => typeof n === 'number' && n >= 0 && n <= 1)
      )
    },
  })
  const saved = slot.read()
  const audio = createAudio(music, effects, saved.found ? saved.value : { music: 0.6, effects: 0.4 })
  return {
    audio,
    toggle() {
      const next = !audio.settings.muted
      slot.write({ ...audio.settings, muted: next })
      audio.setMuted(next)
    },
  }
}
