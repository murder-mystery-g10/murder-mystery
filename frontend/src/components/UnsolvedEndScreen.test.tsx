import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLobbyStore } from '../stores/lobbyStore'
import { UnsolvedEndScreen } from './UnsolvedEndScreen'

const result = {
  correct: { culprit: 'dr_strat', motive: 'inheritance', method: 'poison' },
  reveal: 'The full account of the case.\n\nThe final detail explains the timeline.',
  missed_clues: [
    {
      id: 'B5',
      title: 'The hidden key',
      icon: 'key' as const,
      text: 'A key was found under the armchair.',
      room: 'library',
    },
  ],
  elapsed_seconds: 180,
}

describe('UnsolvedEndScreen', () => {
  beforeEach(() => {
    useLobbyStore.getState().leaveLobby()
  })

  it('displays the server reveal and missed clues without a score breakdown', () => {
    render(<UnsolvedEndScreen result={result} />)

    expect(screen.getByRole('heading', { name: 'The investigation ended unsolved' })).toBeVisible()
    expect(screen.getByText('The full account of the case.')).toBeInTheDocument()
    expect(screen.getByText('The final detail explains the timeline.')).toBeInTheDocument()
    expect(screen.getByText('The hidden key')).toBeInTheDocument()
    expect(screen.queryByText('TOTAL SCORE')).not.toBeInTheDocument()
  })

  it('returns to the lobby when requested', () => {
    const leaveLobby = vi.spyOn(useLobbyStore.getState(), 'leaveLobby')
    render(<UnsolvedEndScreen result={{ ...result, missed_clues: [] }} />)

    fireEvent.click(screen.getByRole('button', { name: /Return to Police Bureau Registry/i }))
    expect(leaveLobby).toHaveBeenCalled()
  })
})
