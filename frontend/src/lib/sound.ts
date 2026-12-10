import { Howl, Howler } from 'howler'
import { create } from 'zustand'
import clockMp3 from '../assets/sounds/clock.mp3'
import clockWebm from '../assets/sounds/clock.webm'
import doorMp3 from '../assets/sounds/door.mp3'
import doorWebm from '../assets/sounds/door.webm'
import paperMp3 from '../assets/sounds/paper.mp3'
import paperWebm from '../assets/sounds/paper.webm'
import rainMp3 from '../assets/sounds/rain.mp3'
import rainWebm from '../assets/sounds/rain.webm'

// Sources and licences: assets/sounds/CREDITS.md. WebM (Opus) loops without a gap; MP3 is the
// fallback for browsers without WebM audio.
const SOURCES = {
  rain: [rainWebm, rainMp3],
  clock: [clockWebm, clockMp3],
  door: [doorWebm, doorMp3],
  paper: [paperWebm, paperMp3],
}

export type Ambience = 'rain' | 'clock'
export type Effect = 'door' | 'paper'
type SoundName = Ambience | Effect

const EFFECT_VOLUME: Record<Effect, number> = { door: 0.45, paper: 0.6 }
const AMBIENCE_FADE_MS = 1200
const MUTED_KEY = 'murder-mystery:sound-muted'

const howls = new Map<SoundName, Howl>()

/** Created on first use, so nothing loads before the game needs it. */
function howl(name: SoundName): Howl {
  let sound = howls.get(name)
  if (!sound) {
    sound = new Howl({
      src: SOURCES[name],
      loop: name === 'rain' || name === 'clock',
      volume: 0,
      preload: true,
    })
    howls.set(name, sound)
  }
  return sound
}

/** Play a short sound once. */
export function playEffect(effect: Effect) {
  const sound = howl(effect)
  sound.volume(EFFECT_VOLUME[effect])
  sound.play()
}

/** The level each loop should reach. Only the latest one counts, even while a file loads. */
const targets: Record<Ambience, number> = { rain: 0, clock: 0 }
/** The playing copy of each loop, so fades read and change that copy's own volume. */
const loopIds = new Map<Ambience, number>()

function applyAmbience(name: Ambience) {
  const sound = howls.get(name)
  // Howler queues calls made while a file loads and can replay them out of order, so wait.
  if (!sound || sound.state() !== 'loaded') return

  const target = targets[name]
  const known = loopIds.get(name)
  const playing = known !== undefined && sound.playing(known)
  if (!playing && target === 0) return
  const current = playing ? (sound.volume(known) as number) : 0
  const id = playing ? known : sound.play()
  loopIds.set(name, id)
  if (current === target) return
  sound.off('fade')
  sound.fade(current, target, AMBIENCE_FADE_MS, id)
  if (target === 0) {
    sound.once('fade', () => {
      sound.stop(id)
      loopIds.delete(name)
    })
  }
}

/**
 * Set the background sounds: each named loop fades to its volume, every other loop fades out.
 * Pass an empty object to stop them all.
 */
export function setAmbience(levels: Partial<Record<Ambience, number>>) {
  for (const name of ['rain', 'clock'] as const) {
    targets[name] = levels[name] ?? 0
    if (targets[name] === 0 && !howls.has(name)) continue
    if (!howls.has(name)) howl(name).once('load', () => applyAmbience(name))
    applyAmbience(name)
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === 'true'
  } catch {
    return false
  }
}

interface SoundState {
  muted: boolean
  toggleMuted: () => void
}

/** The mute switch, remembered in this browser. */
export const useSoundStore = create<SoundState>()((set, get) => ({
  muted: readMuted(),
  toggleMuted: () => {
    const muted = !get().muted
    Howler.mute(muted)
    try {
      localStorage.setItem(MUTED_KEY, String(muted))
    } catch {
      // Storage blocked (private mode): the choice lasts until the page is reloaded.
    }
    set({ muted })
  },
}))

Howler.mute(useSoundStore.getState().muted)
