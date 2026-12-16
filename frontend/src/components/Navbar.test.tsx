import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { useSoundStore } from '../lib/sound'
import { Navbar } from './Navbar'

describe('Navbar sound switch', () => {
  afterEach(() => {
    if (useSoundStore.getState().muted) useSoundStore.getState().toggleMuted()
  })

  it('mutes and unmutes the game sounds', () => {
    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Sound: on' }))
    expect(useSoundStore.getState().muted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Sound: off' }))
    expect(useSoundStore.getState().muted).toBe(false)
  })
})
