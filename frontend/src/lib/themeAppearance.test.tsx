import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ThemeScope } from '../components/ThemeScope'
import { resolveThemeAppearance, useThemeAppearance, type ThemeAppearance } from './themeAppearance'
import { resolveThemeAsset } from './roomArt'

const mockedFutureAppearance: ThemeAppearance = {
  branding: {
    title: 'The Observatory Office',
    subtitle: 'Night Watch • Evidence Review',
    casefileSeal: 'OBSERVATORY OFFICE • FINAL REPORT',
  },
  fonts: {
    serif: "Georgia, 'Times New Roman', serif",
    display: "Georgia, 'Times New Roman', serif",
    typewriter: "'Courier New', monospace",
    ui: 'system-ui, sans-serif',
  },
  palette: { '--desk-bg': '#101b20', '--brass-accent': '#61b6c7' },
}

function AppearanceName() {
  const appearance = useThemeAppearance()
  return <p>{appearance?.branding.title ?? 'Neutral theme'}</p>
}

describe('ThemeScope', () => {
  afterEach(() => {
    document.title = 'Murder Mystery'
  })

  it('resolves future theme configuration and assets from mocked theme files', () => {
    const themeFiles = {
      '../../../themes/future-theme/appearance.json': mockedFutureAppearance,
    }
    const assetFiles = {
      '../../../themes/future-theme/scene.svg': '/assets/future-scene.svg',
    }

    expect(resolveThemeAppearance('future-theme', themeFiles)).toBe(mockedFutureAppearance)
    expect(resolveThemeAsset('future-theme', 'scene.svg', assetFiles)).toBe(
      '/assets/future-scene.svg',
    )
  })

  it('restores the Vornicu branding and palette from the conac theme data', () => {
    render(
      <ThemeScope theme="conac">
        <AppearanceName />
      </ThemeScope>,
    )

    expect(screen.getByText('Turda Police Prefecture')).toBeInTheDocument()
    expect(screen.getByText('Turda Police Prefecture').parentElement).toHaveStyle({
      '--desk-bg': '#100e0c',
      '--brass-accent': '#c29f55',
      '--font-display': "'Cinzel', 'Playfair Display', Georgia, serif",
    })
    expect(document.title).toBe('Murder Mystery — Vornicu Manor, 1926')
  })

  it('falls back to the neutral theme when no appearance file exists', async () => {
    render(
      <ThemeScope theme="missing-theme">
        <AppearanceName />
      </ThemeScope>,
    )

    expect(screen.getByText('Neutral theme')).toBeInTheDocument()
    expect(screen.getByText('Neutral theme').parentElement).not.toHaveStyle({
      '--desk-bg': '#101b20',
    })
  })
})
