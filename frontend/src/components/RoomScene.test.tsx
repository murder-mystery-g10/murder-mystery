import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MapObject } from '../contracts/theme-map'
import { RoomScene } from './RoomScene'

const ARMCHAIR: MapObject = {
  id: 'library.armchair',
  name: 'Armchair',
  zone: [
    { x: 10, y: 10 },
    { x: 40, y: 10 },
    { x: 40, y: 40 },
  ],
} as MapObject

describe('RoomScene atmosphere', () => {
  it('plays lamp light and dust over the room, hidden from screen readers', () => {
    render(<RoomScene image="/library.webp" title="Library" busy={false} onInspect={vi.fn()} />)
    const atmosphere = screen.getByTestId('room-atmosphere')

    expect(atmosphere).toHaveAttribute('aria-hidden', 'true')
    expect(atmosphere.querySelector('.room-lamp')).toBeInTheDocument()
    expect(atmosphere.querySelectorAll('.room-dust span')).toHaveLength(12)
    // The only image a screen reader meets is the room itself.
    expect(screen.getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual([
      'Library',
    ])
  })

  it('shows rain only inside the windows the map marks', () => {
    const window: MapObject = {
      id: 'library.window',
      name: 'Window',
      zone: [
        { x: 30, y: 0 },
        { x: 39, y: 0 },
        { x: 40, y: 29 },
      ],
    } as MapObject
    render(
      <RoomScene
        image="/library.webp"
        title="Library"
        objects={[ARMCHAIR, window]}
        busy={false}
        onInspect={vi.fn()}
      />,
    )
    const panes = screen.getByTestId('room-atmosphere').querySelectorAll('.room-window')
    expect(panes).toHaveLength(1)
    expect((panes[0] as HTMLElement).style.clipPath).toBe('polygon(30% 0%, 39% 0%, 40% 29%)')
    expect(panes[0].querySelector('.room-rain')).toBeInTheDocument()
  })

  it('shows no rain in a room without windows', () => {
    render(
      <RoomScene
        image="/hall.webp"
        title="Hall"
        objects={[ARMCHAIR]}
        busy={false}
        onInspect={vi.fn()}
      />,
    )
    expect(document.querySelector('.room-rain')).not.toBeInTheDocument()
  })

  it('keeps the objects clickable above the atmosphere', () => {
    const onInspect = vi.fn()
    render(
      <RoomScene
        image="/library.webp"
        title="Library"
        objects={[ARMCHAIR]}
        busy={false}
        onInspect={onInspect}
      />,
    )
    // The atmosphere lets clicks through (pointer-events: none) and the zones sit above it.
    fireEvent.click(screen.getByRole('button', { name: 'Armchair' }))
    expect(onInspect).toHaveBeenCalledWith(ARMCHAIR)
  })
})
