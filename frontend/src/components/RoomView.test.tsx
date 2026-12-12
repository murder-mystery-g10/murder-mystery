import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClueCard, RoomAccess } from '../contracts/game-api'
import * as socketLib from '../lib/socket'
import { useGameStore } from '../stores/gameStore'
import { makeSnapshot } from '../test/fixtures'
import { RoomView } from './RoomView'

// Without a map, RoomView falls back to the theme's `<room>.webp` images and built-in names.
vi.mock('../lib/useThemeMap', () => ({ useThemeMap: () => undefined }))

const KEY_RING: ClueCard = {
  id: 'B5',
  title: 'The victim’s key ring',
  icon: 'key',
  text: 'On the floor, under the armchair: Matei’s key ring.',
  room: 'library',
  found_by: 'p1',
}

function setup(location: string, rooms: RoomAccess[], notebook: ClueCard[] = []) {
  const snapshot = makeSnapshot()
  snapshot.lobby.players[0].location = location
  snapshot.rooms = rooms
  snapshot.notebook = notebook
  useGameStore.getState().applySnapshot(snapshot)
  render(<RoomView />)
}

const open = (room: string): RoomAccess => ({ room, yours: true, unlocked: true })
const locked = (room: string, lock: 'key' | 'code'): RoomAccess => ({
  room,
  yours: true,
  unlocked: false,
  lock,
})

function nav() {
  return within(screen.getByRole('navigation', { name: 'Your locations' }))
}

function sceneImage() {
  return screen.getByRole('img', { name: screen.getByRole('heading', { level: 1 }).textContent! })
}

async function expectRoom(name: string, file: string) {
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(name))
  expect(sceneImage()).toHaveAttribute('src', expect.stringContaining(file))
}

describe('RoomView', () => {
  beforeAll(() => {
    // InvestigationBoard uses React Flow, which measures its canvas with ResizeObserver.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  beforeEach(() => {
    vi.spyOn(socketLib, 'emitEnterRoom').mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useGameStore.getState().reset()
  })

  describe('room images', () => {
    it('shows the image of each room on every switch', async () => {
      setup('hall', [open('hall'), open('library'), open('master_bedroom')])
      await expectRoom('Hall', 'hall.webp')

      for (const [name, file] of [
        ['Master bedroom', 'master_bedroom.webp'],
        ['Library', 'library.webp'],
        ['Master bedroom', 'master_bedroom.webp'],
        ['Hall', 'hall.webp'],
        ['Police station', 'interrogation_room.webp'],
        ['Master bedroom', 'master_bedroom.webp'],
      ]) {
        fireEvent.click(nav().getByRole('button', { name }))
        await expectRoom(name, file)
        // Only the current room's image is on screen.
        expect(screen.getAllByRole('img')).toHaveLength(1)
      }
    })

    it('replaces the image element, so the previous room never stays on screen', async () => {
      setup('library', [open('library'), open('master_bedroom')])
      const before = sceneImage()

      fireEvent.click(nav().getByRole('button', { name: 'Master bedroom' }))
      await expectRoom('Master bedroom', 'master_bedroom.webp')

      expect(sceneImage()).not.toBe(before)
      expect(before).not.toBeInTheDocument()
    })
  })

  describe('unlocking a room', () => {
    it('enters the greenhouse after the correct code, also from the police station', async () => {
      const unlock = vi.spyOn(socketLib, 'emitUnlockRoom').mockResolvedValue({ ok: true })
      setup('station', [open('kitchen'), locked('greenhouse', 'code')])

      fireEvent.click(nav().getByRole('button', { name: 'Greenhouse (locked)' }))
      fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1919' } })
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))

      await expectRoom('Greenhouse', 'greenhouse.webp')
      expect(unlock).toHaveBeenCalledWith({ room: 'greenhouse', code: '1919' })
      expect(socketLib.emitEnterRoom).toHaveBeenCalledWith({ room: 'greenhouse' })
      expect(nav().getByRole('button', { name: 'Greenhouse' })).toHaveAttribute(
        'aria-current',
        'location',
      )
      expect(screen.queryByRole('form', { name: /Unlock/ })).not.toBeInTheDocument()
    })

    it('enters the master bedroom after using the right key', async () => {
      vi.spyOn(socketLib, 'emitUnlockRoom').mockResolvedValue({ ok: true })
      setup('library', [open('library'), locked('master_bedroom', 'key')], [KEY_RING])

      fireEvent.click(nav().getByRole('button', { name: 'Master bedroom (locked)' }))
      fireEvent.change(screen.getByLabelText('Key from your notebook'), {
        target: { value: 'B5' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))

      await expectRoom('Master bedroom', 'master_bedroom.webp')
      expect(socketLib.emitEnterRoom).toHaveBeenCalledWith({ room: 'master_bedroom' })
    })

    it('stays in the current room after a wrong code', async () => {
      vi.spyOn(socketLib, 'emitUnlockRoom').mockResolvedValue({ ok: false, error: 'Wrong code.' })
      setup('station', [locked('greenhouse', 'code')])

      fireEvent.click(nav().getByRole('button', { name: 'Greenhouse (locked)' }))
      fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1234' } })
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Wrong code.')
      expect(socketLib.emitEnterRoom).not.toHaveBeenCalled()
      await expectRoom('Police station', 'interrogation_room.webp')
    })

    it('keeps the room unlocked and explains when entering it fails', async () => {
      vi.spyOn(socketLib, 'emitUnlockRoom').mockResolvedValue({ ok: true })
      vi.mocked(socketLib.emitEnterRoom).mockResolvedValue({ ok: false, error: 'Not connected.' })
      setup('station', [locked('greenhouse', 'code')])

      fireEvent.click(nav().getByRole('button', { name: 'Greenhouse (locked)' }))
      fireEvent.change(screen.getByLabelText('Code'), { target: { value: '1919' } })
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Not connected.')
      await expectRoom('Police station', 'interrogation_room.webp')
      // The door is open: one click on the room now enters it.
      expect(nav().getByRole('button', { name: 'Greenhouse' })).toBeEnabled()
    })
  })

  describe('station tools navigation', () => {
    it('switches directly between interrogation room and investigation board in one click', async () => {
      setup('station', [open('hall')])

      fireEvent.click(screen.getByRole('button', { name: 'Interrogation Room' }))
      expect(screen.getByRole('heading', { level: 2, name: 'Interrogation room' })).toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: 'Investigation Board' }))
      expect(
        await screen.findByRole('heading', { level: 2, name: 'Investigation board' }),
      ).toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: 'Interrogation Room' }))
      expect(screen.getByRole('heading', { level: 2, name: 'Interrogation room' })).toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: 'Return to Police Station' }))
      expect(screen.getByRole('heading', { level: 2, name: 'Police Station Tools' })).toBeVisible()
    })
  })
})
