import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoomAccess } from '../contracts/game-api'
import type { ThemeMap } from '../contracts/theme-map'
import * as socketLib from '../lib/socket'
import { playEffect, setAmbience } from '../lib/sound'
import { useGameStore } from '../stores/gameStore'
import { makeSnapshot } from '../test/fixtures'
import { RoomView } from './RoomView'

vi.mock('../lib/sound', () => ({ playEffect: vi.fn(), setAmbience: vi.fn() }))

const zone = [
  { x: 10, y: 10 },
  { x: 20, y: 10 },
  { x: 20, y: 20 },
]
const MAP = {
  schema_version: 1,
  theme_id: 'conac',
  name: 'The Manor',
  station_image: 'interrogation_room.webp',
  rooms: [
    { id: 'hall', name: 'Hall', image: 'hall.webp', objects: [] },
    {
      id: 'library',
      name: 'Library',
      image: 'library.webp',
      objects: [
        { id: 'library.window', name: 'Window', zone },
        { id: 'library.clock', name: 'Clock', zone },
        { id: 'library.armchair', name: 'Armchair', zone },
      ],
    },
  ],
} as unknown as ThemeMap
vi.mock('../lib/useThemeMap', () => ({ useThemeMap: () => ({ theme: 'conac', map: MAP }) }))

const open = (room: string): RoomAccess => ({ room, yours: true, unlocked: true })

function setup(location: string) {
  const snapshot = makeSnapshot()
  snapshot.lobby.players[0].location = location
  snapshot.rooms = [open('hall'), open('library')]
  useGameStore.getState().applySnapshot(snapshot)
  return render(<RoomView />)
}

describe('room sounds', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    // jsdom exposes the dialog element without its modal methods.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false
    }
    vi.spyOn(socketLib, 'emitEnterRoom').mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.mocked(playEffect).mockClear()
    vi.mocked(setAmbience).mockClear()
    useGameStore.getState().reset()
  })

  it('plays soft rain in a room without windows, and no door on arrival', () => {
    setup('hall')
    expect(setAmbience).toHaveBeenLastCalledWith({ rain: 0.12, clock: 0 })
    expect(playEffect).not.toHaveBeenCalled()
  })

  it('opens a door on a move, then plays louder rain and the clock where the room has them', async () => {
    setup('hall')
    fireEvent.click(screen.getByRole('button', { name: 'Library' }))

    await waitFor(() => expect(playEffect).toHaveBeenCalledWith('door'))
    expect(playEffect).toHaveBeenCalledTimes(1)
    expect(setAmbience).toHaveBeenLastCalledWith({ rain: 0.35, clock: 0.3 })
  })

  it('turns a page when a clue is found, not when an object is empty', async () => {
    const inspect = vi
      .spyOn(socketLib, 'emitInspectObject')
      .mockResolvedValueOnce({ ok: true, clues: [], text: 'Nothing here.' })
      .mockResolvedValueOnce({
        ok: true,
        clues: [
          {
            id: 'B5',
            title: 'Key ring',
            icon: 'key',
            text: 'Under the armchair.',
            room: 'library',
            found_by: 'p1',
          },
        ],
      })
    setup('library')

    fireEvent.click(screen.getByRole('button', { name: 'Clock' }))
    await screen.findByText('Nothing here.')
    expect(playEffect).not.toHaveBeenCalledWith('paper')
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }))

    fireEvent.click(screen.getByRole('button', { name: 'Armchair' }))
    await screen.findByText('Under the armchair.')
    expect(playEffect).toHaveBeenCalledWith('paper')
    expect(inspect).toHaveBeenCalledTimes(2)
  })

  it('stops the background sounds when the game screen closes', () => {
    const { unmount } = setup('library')
    unmount()
    expect(setAmbience).toHaveBeenLastCalledWith({})
  })
})
