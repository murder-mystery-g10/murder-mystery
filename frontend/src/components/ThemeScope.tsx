import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import { getThemeAppearance, ThemeContext } from '../lib/themeAppearance'
import { themeAsset } from '../lib/roomArt'

export function ThemeScope({ theme, children }: { theme?: string; children: ReactNode }) {
  const appearance = theme ? getThemeAppearance(theme) : undefined
  const style = useMemo(() => {
    const values: Record<string, string> = {}
    if (appearance) {
      for (const [name, value] of Object.entries(appearance.palette)) {
        if (/^--[a-z0-9-]+$/i.test(name)) values[name] = value
      }
      values['--font-serif'] = appearance.fonts.serif
      values['--font-display'] = appearance.fonts.display
      values['--font-typewriter'] = appearance.fonts.typewriter
      values['--font-ui'] = appearance.fonts.ui
    }
    return values as CSSProperties
  }, [appearance])

  useEffect(() => {
    if (!appearance || !theme || typeof FontFace === 'undefined') return
    let active = true
    const loadedFaces: FontFace[] = []
    void Promise.all(
      (appearance.fontFaces ?? []).map(async (font) => {
        const url = themeAsset(theme, font.file)
        if (!url) return
        try {
          const face = await new FontFace(font.family, `url("${url}")`, {
            weight: font.weight ?? '400',
            style: font.style ?? 'normal',
          }).load()
          if (active) {
            document.fonts.add(face)
            loadedFaces.push(face)
          }
        } catch {
          // A missing theme font falls back to the configured font stack.
        }
      }),
    )
    return () => {
      active = false
      for (const face of loadedFaces) document.fonts.delete(face)
    }
  }, [appearance, theme])

  useEffect(() => {
    document.title = appearance?.branding.documentTitle ?? 'Murder Mystery'
    return () => {
      document.title = 'Murder Mystery'
    }
  }, [appearance])

  return (
    <ThemeContext.Provider value={appearance}>
      <div className="theme-scope" style={style}>
        {children}
      </div>
    </ThemeContext.Provider>
  )
}
