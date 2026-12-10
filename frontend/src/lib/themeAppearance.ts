import { createContext, useContext } from 'react'

export interface ThemeAppearance {
  branding: {
    title: string
    subtitle: string
    casefileSeal: string
    documentTitle?: string
    endingSubtitle?: string
    evidenceCompleteMessage?: string
  }
  fonts: {
    serif: string
    display: string
    typewriter: string
    ui: string
  }
  fontFaces?: Array<{
    family: string
    file: string
    weight?: string
    style?: string
  }>
  palette: Record<string, string>
  assets?: {
    interrogationBackground?: string
    portraits?: Record<string, string>
  }
}

const appearances = import.meta.glob<ThemeAppearance>('../../../themes/*/appearance.json', {
  import: 'default',
  eager: true,
})

export function resolveThemeAppearance(
  theme: string,
  themeFiles: Record<string, ThemeAppearance>,
): ThemeAppearance | undefined {
  return themeFiles[`../../../themes/${theme}/appearance.json`]
}

export function getThemeAppearance(theme: string): ThemeAppearance | undefined {
  return resolveThemeAppearance(theme, appearances)
}

export const ThemeContext = createContext<ThemeAppearance | undefined>(undefined)

export function useThemeAppearance(): ThemeAppearance | undefined {
  return useContext(ThemeContext)
}
