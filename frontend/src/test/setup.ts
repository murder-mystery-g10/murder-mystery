import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => cleanup())

// jsdom plays no audio: every test gets the fake Howler (src/test/howlerMock.ts).
vi.mock('howler', () => import('./howlerMock'))
