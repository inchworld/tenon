import type { AudioClip, AudioSource } from 'cc'
import { createScope } from '../core/index'
import { onForeground } from '../lifecycle/index'
type Channel = Pick<AudioSource, 'volume' | 'clip' | 'loop' | 'play' | 'pause' | 'stop'>
export interface Volumes {
  music: number
  effects: number
  muted: boolean
}
function volume(n: number) {
  if (!(n >= 0 && n <= 1)) throw RangeError('Volume must be 0..1')
  return n
}
/** Supply two distinct game-owned sources without playOnAwake. One interruptible effect channel. */
export function createAudio(
  music: Channel,
  effects: Channel & Partial<Pick<AudioSource, 'playOneShot'>>,
  initial: Partial<Volumes> = {},
  subscribe = onForeground,
) {
  if (music === effects) throw Error('Use separate audio sources')
  const scope = createScope()
  let muted = initial.muted ?? false,
    m = volume(initial.music ?? 1),
    s = volume(initial.effects ?? 1)
  let gain = 1
  let foreground = true,
    paused = false,
    ads = 0
  let wanted = false,
    playing = false,
    effect = false
  const audible = () => !scope.disposed && foreground && !paused && !ads && !muted
  function stopEffect() {
    if (!effect) return
    effect = false
    effects.stop()
  }
  function update() {
    if (scope.disposed) return
    const musicLevel = muted ? 0 : m * gain
    const effectLevel = muted ? 0 : s
    if (music.volume !== musicLevel) music.volume = musicLevel
    if (effects.volume !== effectLevel) effects.volume = effectLevel
    const next = audible() && wanted
    if (!audible()) stopEffect()
    if (next !== playing) {
      if (next) music.play()
      else music.pause()
      playing = next
    }
  }
  function stopMusic() {
    if (!wanted) return
    playing = wanted = false
    music.stop()
  }
  scope.own(stopEffect)
  scope.own(stopMusic)
  try {
    scope.own(
      subscribe((shown) => {
        foreground = shown
        update()
      }),
    )
    update()
  } catch (error) {
    scope.dispose()
    throw error
  }
  return {
    get settings(): Volumes {
      return { music: m, effects: s, muted }
    },
    setMuted(value: boolean) {
      muted = value
      update()
    },
    setMusicVolume(value: number) {
      m = volume(value)
      update()
    },
    setEffectsVolume(value: number) {
      s = volume(value)
      update()
    },
    setPaused(value: boolean) {
      paused = value
      update()
    },
    /** Release in finally around an ad request. Holds nest. */
    holdForAd() {
      ads++
      update()
      let held = true
      return () => {
        if (held) {
          held = false
          ads--
          update()
        }
      }
    },
    playMusic(clip: AudioClip) {
      if (scope.disposed) return
      stopMusic()
      music.clip = clip
      music.loop = true
      wanted = true
      update()
    },
    stopMusic,
    /** Relative to user volume. Pass dt * speed for gradual changes. */
    duck(ratio: number, blend = 1) {
      const delta = (volume(ratio) - gain) * volume(blend)
      if (scope.disposed || delta === 0) return
      gain += delta
      if (Math.abs(ratio - gain) < 1e-6) gain = ratio
      if (!muted && m) music.volume = m * gain
    },
    /** Fire and forget. Already playing one-shots cannot be interrupted. */
    oneShot(clip: AudioClip, level = 1) {
      if (!audible() || !s || !effects.playOneShot) return false
      effects.playOneShot(clip, volume(level))
      return true
    },
    playEffect(clip: AudioClip) {
      if (!audible()) return
      stopEffect()
      effects.clip = clip
      effects.loop = false
      effects.play()
      effect = true
    },
    stopEffect,
    dispose() {
      if (scope.disposed) return
      const errors = scope.dispose()
      if (errors.length) throw errors[0]
    },
  }
}
