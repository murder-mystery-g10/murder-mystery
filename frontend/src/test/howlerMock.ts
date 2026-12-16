import { vi } from 'vitest'

/** Fake Howler for tests: jsdom plays no audio. Tests read `FakeHowl.instances`. */
export class FakeHowl {
  static instances: FakeHowl[] = []
  static nextLoadState: 'loading' | 'loaded' = 'loaded'
  /** The fake plays one copy per sound, always with this id. */
  static SOUND_ID = 1001
  src: string[]
  isPlaying = false
  /** 'loaded' at once, like a cached file; a test can set 'loading' and emit('load') later. */
  loadState: 'loading' | 'loaded' = FakeHowl.nextLoadState
  currentVolume: number
  listeners = new Map<string, (() => void)[]>()
  play = vi.fn(() => {
    this.isPlaying = true
    return FakeHowl.SOUND_ID
  })
  stop = vi.fn(() => {
    this.isPlaying = false
    return this
  })
  fade = vi.fn((_from: number, to: number) => {
    this.currentVolume = to
    return this
  })

  constructor(options: { src: string[]; volume?: number }) {
    this.src = options.src
    this.currentVolume = options.volume ?? 1
    FakeHowl.instances.push(this)
  }

  state() {
    return this.loadState
  }

  playing() {
    return this.isPlaying
  }

  /** Like Howler: no argument or a sound id reads the volume, a number from 0 to 1 sets it. */
  volume(value?: number) {
    if (value === undefined || value === FakeHowl.SOUND_ID) return this.currentVolume
    this.currentVolume = value
    return this
  }

  once(event: string, listener: () => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return this
  }

  off(event: string) {
    this.listeners.delete(event)
    return this
  }

  /** What Howler does when a fade ends: call the `once` listeners. */
  emit(event: string) {
    if (event === 'load') this.loadState = 'loaded'
    const listeners = this.listeners.get(event) ?? []
    this.listeners.delete(event)
    for (const listener of listeners) listener()
  }
}

export const Howl = FakeHowl
export const Howler = { mute: vi.fn() }
