import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlayerPresence } from './PlayerPresence'

const players = [
  {
    id: 'p1',
    name: 'Inspector Ion',
    is_host: true,
    connected: true,
    location: 'station',
    rooms_shared: false,
  },
  {
    id: 'p2',
    name: 'Detective Maria',
    is_host: false,
    connected: false,
    offline_since: '2026-12-13T12:00:00Z',
    rooms_shared: true,
    location: 'library',
  },
]

describe('PlayerPresence', () => {
  it('marks offline players and shows one persistent shared-rooms notice', () => {
    const { rerender } = render(
      <PlayerPresence players={players} you="p1" roomLabel={(room) => room} />,
    )

    expect(screen.getByText('Offline · library')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Rooms and notebook clues from Detective Maria are available to the team.',
    )

    rerender(<PlayerPresence players={players} you="p1" roomLabel={(room) => room} />)
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })

  it('does not show a room-sharing notice for the current player or unshared rooms', () => {
    render(<PlayerPresence players={players.slice(0, 1)} you="p1" roomLabel={(room) => room} />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
