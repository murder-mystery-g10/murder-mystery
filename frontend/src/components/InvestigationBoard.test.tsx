import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGameStore } from '../stores/gameStore'
import { makeSnapshot } from '../test/fixtures'
import { InvestigationBoard } from './InvestigationBoard'

beforeAll(() => {
  // React Flow measures its canvas; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  // jsdom exposes the dialog element without its modal methods.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
})

function setup() {
  const snapshot = makeSnapshot()
  snapshot.board.items = [
    {
      id: 'pin',
      added_by: 'p2',
      kind: 'clue',
      ref: 'shared',
      x: 0,
      y: 0,
      clue: {
        id: 'shared',
        found_by: 'p2',
        title: 'Clue found by a teammate',
        text: 'Shared description',
        room: 'hall',
        icon: 'key',
      },
    },
  ]
  useGameStore.getState().applySnapshot(snapshot)
  const pinBoardItem = vi.fn().mockResolvedValue({ ok: true })
  useGameStore.setState({ pinBoardItem })
  render(<InvestigationBoard onReturnToStation={vi.fn()} />)
  return { pinBoardItem }
}

describe('InvestigationBoard', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    useGameStore.getState().reset()
  })

  it('shows a clue pinned by a teammate from its card on the board', () => {
    setup()
    expect(screen.getAllByText('Clue found by a teammate').length).toBeGreaterThan(0)
    expect(screen.queryByText('Unavailable evidence')).not.toBeInTheDocument()
  })

  it('pins a suspect on the shared board', async () => {
    const { pinBoardItem } = setup()
    fireEvent.click(screen.getByRole('button', { name: /Dr\. Ilie Strat/ }))
    await waitFor(() =>
      expect(pinBoardItem).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'suspect', ref: 'strat' }),
      ),
    )
  })

  it('shows the server refusal when a pin fails', async () => {
    const { pinBoardItem } = setup()
    pinBoardItem.mockResolvedValue({ ok: false, error: 'Go to the police station first.' })
    fireEvent.click(screen.getByRole('button', { name: /Dr\. Ilie Strat/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Go to the police station first.')
  })

  describe('enlarging a card', () => {
    const LONG_CLUE =
      'On the floor, half hidden in the shadow under the armchair: Matei’s key ring, with the ' +
      'brass key to the master bedroom and a smaller key nobody in the house can explain.'
    const LONG_ANSWER =
      'I took his pulse at half past nine, as I always do on Sundays. He was tired, but his ' +
      'heart was steady. I left the drops on the tray and went back to the library fire.'
    const LONG_NOTE =
      'Ana says the stopper was black, but the bottle on the tray now has a white one. ' +
      'Who changed it, and when? Check the doctor’s bag and the kitchen stove.'

    function setupAllKinds() {
      const snapshot = makeSnapshot()
      snapshot.interrogations = [
        {
          suspect: 'strat',
          questions_left: 2,
          entries: [
            {
              id: 'q1',
              suspect: 'strat',
              asked_by: 'p1',
              question: 'When did you last see Matei alive?',
              answer: LONG_ANSWER,
              emotion: 'calm',
              intensity: 1,
            },
          ],
        },
      ]
      snapshot.board.items = [
        {
          id: 'card-clue',
          added_by: 'p1',
          kind: 'clue',
          ref: 'B5',
          x: 0,
          y: 0,
          clue: {
            id: 'B5',
            found_by: 'p1',
            title: 'The victim’s key ring',
            text: LONG_CLUE,
            room: 'library',
            icon: 'key',
          },
        },
        { id: 'card-suspect', added_by: 'p1', kind: 'suspect', ref: 'strat', x: 280, y: 0 },
        { id: 'card-quote', added_by: 'p2', kind: 'quote', ref: 'q1', x: 560, y: 0 },
        { id: 'card-note', added_by: 'p2', kind: 'note', text: LONG_NOTE, x: 0, y: 210 },
      ]
      useGameStore.getState().applySnapshot(snapshot)
      render(<InvestigationBoard onReturnToStation={vi.fn()} />)
    }

    // React Flow keeps cards hidden until it measures them, and jsdom measures nothing, so the
    // card buttons are found by label instead of by role.
    async function enlarge(title: string) {
      fireEvent.click(await screen.findByLabelText(`Enlarge ${title}`))
      return screen.findByRole('dialog', { name: title })
    }

    it.each([
      ['The victim’s key ring', ['Evidence', 'Found in library', LONG_CLUE]],
      [
        'Dr. Ilie Strat',
        ['Suspect', 'Family Doctor', 'Matei was a good friend. I tried to save him.'],
      ],
      [
        'Dr. Ilie Strat — Interview answer',
        [
          'Interview quote',
          'Question: When did you last see Matei alive?',
          `Answer: ${LONG_ANSWER}`,
        ],
      ],
      ['Team note', ['Team note', LONG_NOTE]],
    ])('shows the full %s card enlarged', async (title, texts) => {
      setupAllKinds()
      const dialog = within(await enlarge(title))
      for (const text of texts) expect(dialog.getByText(text)).toBeInTheDocument()
    })

    it('closes with Esc', async () => {
      setupAllKinds()
      const dialog = await enlarge('Dr. Ilie Strat')
      // Browsers turn Esc on a modal dialog into a cancel event.
      fireEvent(dialog, createEvent('cancel', dialog, { cancelable: true }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('closes with a click outside, but not with a click inside', async () => {
      setupAllKinds()
      const dialog = await enlarge('Team note')
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 100, y: 100, width: 400, height: 300 }),
      )

      fireEvent.pointerDown(within(dialog).getByText(LONG_NOTE), { clientX: 200, clientY: 200 })
      fireEvent.click(within(dialog).getByText(LONG_NOTE), { clientX: 200, clientY: 200 })
      expect(screen.getByRole('dialog', { name: 'Team note' })).toBeInTheDocument()

      // Selecting text inside and releasing over the backdrop keeps it open.
      fireEvent.pointerDown(within(dialog).getByText(LONG_NOTE), { clientX: 200, clientY: 200 })
      fireEvent.click(dialog, { clientX: 20, clientY: 20 })
      expect(screen.getByRole('dialog', { name: 'Team note' })).toBeInTheDocument()

      fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 })
      fireEvent.click(dialog, { clientX: 20, clientY: 20 })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('closes with the close button and does not remove the card', async () => {
      setupAllKinds()
      const removeBoardItem = vi.fn().mockResolvedValue({ ok: true })
      useGameStore.setState({ removeBoardItem })
      const dialog = await enlarge('The victim’s key ring')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close details' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(removeBoardItem).not.toHaveBeenCalled()
    })

    it('keeps the note editor open on a click outside, so typing is not lost', async () => {
      setupAllKinds()
      fireEvent.click(await screen.findByText('Edit note'))
      const dialog = await screen.findByRole('dialog', { name: 'Edit team note' })
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 100, y: 100, width: 400, height: 300 }),
      )
      fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 })
      fireEvent.click(dialog, { clientX: 20, clientY: 20 })
      expect(screen.getByRole('dialog', { name: 'Edit team note' })).toBeInTheDocument()
    })
  })

  it('shows a colour legend matching the board card categories and tray groups', () => {
    setup()
    const legend = screen.getByRole('list', { name: 'Board colour legend' })
    const entries = within(legend).getAllByRole('listitem')
    expect(entries.map((item) => [item.getAttribute('data-kind'), item.textContent])).toEqual([
      ['clue', 'Clues'],
      ['suspect', 'Suspects'],
      ['quote', 'Questions'],
      ['note', 'Team notes'],
    ])

    const tray = screen.getByRole('complementary', { name: 'Available items to pin' })
    expect(within(tray).getByRole('region', { name: 'Clues' })).toHaveAttribute('data-kind', 'clue')
    expect(within(tray).getByRole('region', { name: 'Suspects' })).toHaveAttribute(
      'data-kind',
      'suspect',
    )
    expect(within(tray).getByRole('region', { name: 'Interview quotes' })).toHaveAttribute(
      'data-kind',
      'quote',
    )
    expect(within(tray).getByLabelText('Free note').closest('form')).toHaveAttribute(
      'data-kind',
      'note',
    )
  })
})
