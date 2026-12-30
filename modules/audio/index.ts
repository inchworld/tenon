/**
 * @summary 双通道音乐/音效、静音、音量、广告占用与 duck。
 * @keywords 音量 静音 音乐 音效 声音 mute music sound
 * @limit music 与 effects 须为不同 AudioSource 且不使用 playOnAwake；oneShot 不可中断。
 * @example examples/settings.ts
 * @verify 切场景/前后台保持静音，取消静音恢复两路音量，广告占用恢复。
 */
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
  // Source methods can synchronously switch clips. An older failure may only
  // restore its own state so a later stop or dispose can retry.
  let musicRevision = 0,
    effectRevision = 0
  const audible = () => !scope.disposed && foreground && !paused && !ads && !muted
  function stopEffect() {
    if (!effect) return
    const revision = effectRevision
    effect = false
    try {
      effects.stop()
    } catch (error) {
      if (!scope.disposed && revision === effectRevision) effect = true
      throw error
    }
  }
  function syncMusic() {
    const next = audible() && wanted
    if (next === playing) return
    const revision = musicRevision
    playing = next
    try {
      if (next) music.play()
      else music.pause()
    } catch (error) {
      if (wanted && revision === musicRevision) playing = !next
      throw error
    }
  }
  function update() {
    if (scope.disposed) return
    const musicLevel = muted ? 0 : m * gain
    const effectLevel = muted ? 0 : s
    if (music.volume !== musicLevel) music.volume = musicLevel
    if (effects.volume !== effectLevel) effects.volume = effectLevel
    try {
      if (!audible()) stopEffect()
    } finally {
      syncMusic()
    }
  }
  function stopMusic() {
    if (!wanted) return
    const revision = musicRevision,
      wasPlaying = playing
    playing = wanted = false
    try {
      music.stop()
    } catch (error) {
      if (!scope.disposed && revision === musicRevision) {
        wanted = true
        playing = wasPlaying
      }
      throw error
    }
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
      try {
        update()
      } catch (error) {
        ads--
        try {
          syncMusic()
        } catch {
          // Report the original acquisition failure even if playback cannot resume.
        }
        throw error
      }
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
      const revision = ++musicRevision
      stopMusic()
      if (scope.disposed || revision !== musicRevision) return
      music.clip = clip
      if (scope.disposed || revision !== musicRevision) return
      music.loop = true
      if (scope.disposed || revision !== musicRevision) return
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
      const revision = ++effectRevision
      stopEffect()
      if (!audible() || revision !== effectRevision) return
      effects.clip = clip
      if (!audible() || revision !== effectRevision) return
      effects.loop = false
      if (!audible() || revision !== effectRevision) return
      effect = true
      effects.play()
    },
    stopEffect,
    dispose() {
      if (scope.disposed) return
      const errors = scope.dispose()
      if (errors.length) throw errors[0]
    },
  }
}
