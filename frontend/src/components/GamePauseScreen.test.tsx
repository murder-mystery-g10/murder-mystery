import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GamePauseScreen } from './GamePauseScreen'

describe('GamePauseScreen', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts down to the server deadline without deciding when play resumes', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T12:00:00.000Z'))
    const deadline = '2026-12-13T12:01:02.000Z'

    render(<GamePauseScreen endsAt={deadline} />)

    expect(screen.getByTestId('pause-countdown')).toHaveTextContent('1:02')
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.getByTestId('pause-countdown')).toHaveTextContent('0:59')

    act(() => vi.advanceTimersByTime(59_000))
    expect(screen.getByTestId('pause-countdown')).toHaveTextContent('0:00')
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('updates when the server deadline changes', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T12:00:00.000Z'))
    const { rerender } = render(<GamePauseScreen endsAt="2026-12-13T12:02:00.000Z" />)

    expect(screen.getByTestId('pause-countdown')).toHaveTextContent('2:00')
    rerender(<GamePauseScreen endsAt="2026-12-13T12:00:08.000Z" />)
    expect(screen.getByTestId('pause-countdown')).toHaveTextContent('0:08')
  })
})
