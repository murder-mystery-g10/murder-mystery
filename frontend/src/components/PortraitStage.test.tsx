import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMOTION_FADE_MS, PortraitStage } from './PortraitStage'
import { ThemeScope } from './ThemeScope'

// jsdom loads no images, so each portrait stays an empty canvas: enough to check the layers.
function portraits(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLCanvasElement>('canvas.interrogation-portrait')]
}

describe('PortraitStage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const props = { theme: 'conac', archetype: 'doctor', name: 'Dr. Ilie Strat' }

  it('shows one portrait tagged with its emotion, for the breathing and shake styles', () => {
    const { container } = render(
      <ThemeScope theme="conac">
        <PortraitStage {...props} emotion="angry" />
      </ThemeScope>,
    )
    expect(portraits(container)).toHaveLength(1)
    expect(screen.getByRole('img', { name: 'Dr. Ilie Strat, angry' })).toHaveAttribute(
      'data-emotion',
      'angry',
    )
  })

  it('fades from the previous emotion to the new one, then drops the previous one', () => {
    const { container, rerender } = render(
      <ThemeScope theme="conac">
        <PortraitStage {...props} emotion="calm" />
      </ThemeScope>,
    )
    rerender(
      <ThemeScope theme="conac">
        <PortraitStage {...props} emotion="angry" />
      </ThemeScope>,
    )

    const [leaving, current] = portraits(container)
    expect(leaving).toHaveAttribute('data-emotion', 'calm')
    expect(leaving).toHaveAttribute('data-leaving')
    expect(leaving).toHaveAttribute('aria-hidden', 'true')
    expect(current).not.toHaveAttribute('data-leaving')
    // Screen readers only ever see the current emotion.
    expect(screen.getAllByRole('img')).toEqual([current])
    expect(current).toHaveAccessibleName('Dr. Ilie Strat, angry')

    act(() => vi.advanceTimersByTime(EMOTION_FADE_MS))
    expect(portraits(container)).toEqual([current])
  })

  it('keeps at most two portraits when the emotion changes quickly', () => {
    const { container, rerender } = render(<PortraitStage {...props} emotion="calm" />)
    rerender(<PortraitStage {...props} emotion="nervous" />)
    rerender(<PortraitStage {...props} emotion="angry" />)

    expect(portraits(container).map((canvas) => canvas.dataset.emotion)).toEqual([
      'nervous',
      'angry',
    ])
    act(() => vi.advanceTimersByTime(EMOTION_FADE_MS))
    expect(portraits(container).map((canvas) => canvas.dataset.emotion)).toEqual(['angry'])
  })

  it('shows no fallback text for the portrait that is fading out', () => {
    const { rerender } = render(<PortraitStage {...props} archetype="unknown" emotion="calm" />)
    rerender(<PortraitStage {...props} archetype="unknown" emotion="sad" />)
    expect(screen.getAllByText('Portrait unavailable for Dr. Ilie Strat.')).toHaveLength(1)
  })
})
