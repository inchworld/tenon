import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'

const { createAudio } = runtime()('audio')
function channel() {
  return {
    playing: false,
    volume: 1,
    plays: 0,
    stops: 0,
    play() {
      this.plays++
      this.playing = true
      this.onPlay?.()
    },
    pause() {
      this.onPause?.()
      this.playing = false
    },
    stop() {
      this.stops++
      const plays = this.plays
      this.onStop?.()
      if (plays === this.plays) this.playing = false
    },
  }
}
function setup() {
  const music = channel(),
    effects = channel()
  const audio = createAudio(music, effects, {}, () => () => {})
  audio.playMusic('track')
  audio.playEffect('sound')
  return { audio, music, effects }
}

test('audio | a transient stop failure can be retried on dispose for either channel', () => {
  for (const which of ['music', 'effects']) {
    const { audio, music, effects } = setup()
    const failed = which === 'music' ? music : effects
    failed.onStop = () => {
      if (failed.stops === 1) throw Error('transient')
    }
    assert.throws(() => (which === 'music' ? audio.stopMusic() : audio.setPaused(true)), /transient/)
    if (which === 'effects') assert(!music.playing)
    audio.dispose()
    audio.dispose()
    assert.equal(failed.stops, 2)
    assert(!music.playing && !effects.playing)
  }
})

test('audio | failed ad acquisition rolls back, later nested holds still pause and resume once', () => {
  for (const which of ['pause', 'stop']) {
    const { audio, music, effects } = setup()
    const fail = () => {
      throw Error('acquire')
    }
    if (which === 'pause') music.onPause = fail
    else effects.onStop = fail
    assert.throws(() => audio.holdForAd(), /acquire/)
    music.onPause = effects.onStop = undefined
    assert(music.playing)
    audio.playEffect('after')
    assert.equal(effects.plays, 2)
    const before = music.plays
    const release = audio.holdForAd(),
      other = audio.holdForAd()
    release()
    release()
    assert(!music.playing && !effects.playing)
    other()
    other()
    assert(music.playing)
    assert.equal(music.plays, before + 1)
    audio.dispose()
  }
})

test('audio | a successful reentrant hold outlives its failed outer acquisition', () => {
  const { audio, music, effects } = setup()
  let nested
  effects.onStop = () => {
    effects.onStop = undefined
    nested = audio.holdForAd()
    throw Error('outer')
  }
  assert.throws(() => audio.holdForAd(), /outer/)
  assert(!music.playing)
  nested()
  assert(music.playing)
  audio.dispose()
})

test('audio | failed hold respects a replacement track and mute set during pause', () => {
  const { audio, music } = setup()
  music.onPause = () => {
    music.onPause = undefined
    audio.playMusic('new')
    audio.setMuted(true)
    throw Error('pause')
  }
  assert.throws(() => audio.holdForAd(), /pause/)
  assert(!music.playing)
  assert.equal(music.plays, 1)
  audio.setMuted(false)
  assert.equal(music.clip, 'new')
  assert.equal(music.plays, 2)
  assert(music.playing)
  audio.dispose()
})

test('audio | a stop callback can replace the current clip without an older play overwriting it', () => {
  for (const which of ['music', 'effects']) {
    const { audio, music, effects } = setup()
    const source = which === 'music' ? music : effects
    const play = which === 'music' ? audio.playMusic : audio.playEffect
    source.onStop = () => {
      source.onStop = undefined
      play('new')
    }
    play('stale')
    assert.equal(source.clip, 'new')
    assert.equal(source.plays, 2)
    assert(source.playing)
    audio.dispose()
    assert.equal(source.stops, 2)
  }
})

test('audio | failed stop cannot resurrect a reentrant replacement that was already stopped', () => {
  for (const which of ['music', 'effects']) {
    const { audio, music, effects } = setup()
    const source = which === 'music' ? music : effects
    const play = which === 'music' ? audio.playMusic : audio.playEffect
    const stop = which === 'music' ? audio.stopMusic : audio.stopEffect
    source.onStop = () => {
      source.onStop = undefined
      stop()
      play('new')
      stop()
      throw Error('old')
    }
    assert.throws(stop, /old/)
    audio.setPaused(true)
    audio.setPaused(false)
    audio.dispose()
    assert.equal(source.stops, 2)
    assert(!source.playing)
  }
})

test('audio | disposing during playback prevents late starts and stops both active channels', () => {
  const { audio, music, effects } = setup()
  music.onStop = audio.dispose
  audio.playMusic('stale')
  assert.equal(music.clip, 'track')
  assert(!music.playing && !effects.playing)
  const fresh = setup()
  fresh.effects.onPlay = fresh.audio.dispose
  fresh.audio.playEffect('new')
  assert(!fresh.music.playing && !fresh.effects.playing)
})

test('audio | clip and loop setters cannot restart playback after disposal or replacement', () => {
  for (const key of ['clip', 'loop']) {
    for (const which of ['music', 'effects']) {
      for (const replace of [false, true]) {
        const { audio, music, effects } = setup()
        const source = which === 'music' ? music : effects
        const play = which === 'music' ? audio.playMusic : audio.playEffect
        Object.defineProperty(source, key, {
          configurable: true,
          set(value) {
            delete source[key]
            source[key] = value
            if (replace) play('new')
            else audio.dispose()
          },
        })
        play('old')
        assert.equal(source.plays, replace ? 2 : 1)
        assert.equal(source.playing, replace)
        if (replace) assert.equal(source.clip, 'new')
        audio.dispose()
        assert(!source.playing)
      }
    }
  }
})
