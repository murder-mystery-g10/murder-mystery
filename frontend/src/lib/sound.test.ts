import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeHowl } from '../test/howlerMock'

let FakeHowlClass: typeof FakeHowl

// A fresh module per test: the loaded sounds and the mute switch live in module state.
// Each test starts with no sounds loaded.
async function load() {
  vi.resetModules()
  const howler = (await import('howler')) as unknown as typeof import('../test/howlerMock')
  FakeHowlClass = howler.Howl
  FakeHowlClass.instances = []
  const sound = await import('./sound')
  return { sound, Howler: howler.Howler }
}

function named(name: string) {
  return FakeHowlClass.instances.find((howl) => howl.src[0].includes(name))
}

describe('sound', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => vi.restoreAllMocks())

  it('plays an effect once, WebM first with an MP3 fallback', async () => {
    const { sound } = await load()
    sound.playEffect('door')

    const door = named('door')!
    expect(door.src).toHaveLength(2)
    expect(door.src[0]).toMatch(/door.*\.webm/)
    expect(door.src[1]).toMatch(/door.*\.mp3/)
    expect(door.play).toHaveBeenCalledTimes(1)
    expect(door.volume()).toBeGreaterThan(0)
  })

  it('fades loops in and out, and only loads the ones in use', async () => {
    const { sound } = await load()
    sound.setAmbience({ rain: 0.35 })

    const rain = named('rain')!
    expect(rain.play).toHaveBeenCalledTimes(1)
    expect(rain.fade).toHaveBeenLastCalledWith(0, 0.35, expect.any(Number), expect.any(Number))
    expect(named('clock')).toBeUndefined()

    sound.setAmbience({ rain: 0.12, clock: 0.3 })
    expect(rain.play).toHaveBeenCalledTimes(1) // no second copy of the loop
    expect(rain.fade).toHaveBeenLastCalledWith(0.35, 0.12, expect.any(Number), expect.any(Number))
    expect(named('clock')!.fade).toHaveBeenLastCalledWith(
      0,
      0.3,
      expect.any(Number),
      expect.any(Number),
    )

    sound.setAmbience({})
    expect(rain.fade).toHaveBeenLastCalledWith(0.12, 0, expect.any(Number), expect.any(Number))
    // A loop stops only once its fade-out has finished.
    expect(rain.stop).not.toHaveBeenCalled()
    rain.emit('fade')
    named('clock')!.emit('fade')
    expect(rain.stop).toHaveBeenCalled()
    expect(named('clock')!.stop).toHaveBeenCalled()
  })

  it('keeps a loop playing when it comes back before its fade-out ends', async () => {
    const { sound } = await load()
    sound.setAmbience({ rain: 0.35 })
    sound.setAmbience({})
    sound.setAmbience({ rain: 0.12 })

    const rain = named('rain')!
    rain.emit('fade')
    expect(rain.stop).not.toHaveBeenCalled()
    expect(rain.fade).toHaveBeenLastCalledWith(0, 0.12, expect.any(Number), expect.any(Number))
  })

  it('applies only the latest level once a loop has finished loading', async () => {
    const { sound } = await load()
    FakeHowlClass.nextLoadState = 'loading'
    // Entering a room: a first guess before the room map arrives, then the real level.
    sound.setAmbience({ rain: 0.12 })
    sound.setAmbience({ rain: 0.35 })
    FakeHowlClass.nextLoadState = 'loaded'

    const rain = named('rain')!
    expect(rain.play).not.toHaveBeenCalled()
    rain.emit('load')
    expect(rain.play).toHaveBeenCalledTimes(1)
    expect(rain.fade).toHaveBeenCalledTimes(1)
    expect(rain.fade).toHaveBeenLastCalledWith(0, 0.35, expect.any(Number), expect.any(Number))
  })

  it('mutes everything and remembers the choice', async () => {
    const { sound, Howler } = await load()
    expect(sound.useSoundStore.getState().muted).toBe(false)

    sound.useSoundStore.getState().toggleMuted()
    expect(Howler.mute).toHaveBeenLastCalledWith(true)
    expect(localStorage.getItem('murder-mystery:sound-muted')).toBe('true')

    // A new page load starts muted.
    const reloaded = await load()
    expect(reloaded.sound.useSoundStore.getState().muted).toBe(true)
    expect(reloaded.Howler.mute).toHaveBeenLastCalledWith(true)
  })

  it('still mutes when the browser blocks storage', async () => {
    const { sound, Howler } = await load()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    sound.useSoundStore.getState().toggleMuted()
    expect(Howler.mute).toHaveBeenLastCalledWith(true)
    expect(sound.useSoundStore.getState().muted).toBe(true)
  })
})
