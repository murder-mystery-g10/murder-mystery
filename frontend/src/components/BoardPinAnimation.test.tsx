import { act, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { BoardItem } from '../contracts/game-api'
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
})

const note = (id: string, text: string): BoardItem => ({
  id,
  added_by: 'p2',
  kind: 'note',
  text,
  x: 0,
  y: 0,
})

function card(container: HTMLElement, text: string) {
  return [...container.querySelectorAll('.investigation-board-card')].find((element) =>
    element.textContent?.includes(text),
  )
}

describe('pin animation on the investigation board', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useGameStore.getState().reset()
  })

  it('drops in cards pinned while the board is open, not the ones already there', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const snapshot = makeSnapshot()
    snapshot.board.items = [note('old', 'Already on the board')]
    useGameStore.getState().applySnapshot(snapshot)
    const { container, findByText } = render(<InvestigationBoard onReturnToStation={vi.fn()} />)

    await findByText('Already on the board')
    expect(card(container, 'Already on the board')).not.toHaveAttribute('data-new')

    // A teammate pins a note a few seconds later.
    now.mockReturnValue(1_005_000)
    act(() => {
      useGameStore.getState().applyBoardState({
        items: [...snapshot.board.items, note('new', 'Pinned just now')],
        links: [],
      })
    })

    await findByText('Pinned just now')
    expect(card(container, 'Pinned just now')).toHaveAttribute('data-new', 'true')
    expect(card(container, 'Already on the board')).not.toHaveAttribute('data-new')
  })
})
