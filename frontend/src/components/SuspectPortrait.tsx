import { useEffect, useRef, useState } from 'react'
import type { Emotion } from '../contracts/game-api'
import { themeAsset } from '../lib/roomArt'
import { useThemeAppearance } from '../lib/themeAppearance'

/** Existing portraits are green-screen plates. Key them at runtime, preserving source assets. */
export function SuspectPortrait({
  theme,
  archetype,
  portrait,
  emotion,
  name,
  leaving = false,
}: {
  theme: string
  archetype: string
  portrait?: string | null
  emotion: Emotion
  name: string
  /** The previous emotion while the next one fades in: decorative, hidden from screen readers. */
  leaving?: boolean
}) {
  const appearance = useThemeAppearance()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  const portraitPath = portrait || appearance?.assets?.portraits?.[archetype]
  const src = themeAsset(theme, portraitPath?.replaceAll('{emotion}', emotion))
  const fallbackSrc = themeAsset(theme, portraitPath?.replaceAll('{emotion}', 'calm'))
  const resolvedSrc = src ?? fallbackSrc
  useEffect(() => {
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (cancelled || !canvas.current) return
      const target = canvas.current
      target.width = image.naturalWidth
      target.height = image.naturalHeight
      const context = target.getContext('2d', { willReadFrequently: true })
      if (!context) {
        setFailed(true)
        return
      }
      try {
        context.drawImage(image, 0, 0)
        const pixels = context.getImageData(0, 0, target.width, target.height)
        for (let i = 0; i < pixels.data.length; i += 4) {
          const [r, g, b] = [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]]
          if (g > 100 && g > r * 1.4 && g > b * 1.4) pixels.data[i + 3] = 0
        }
        context.putImageData(pixels, 0, 0)
        setFailed(false)
      } catch {
        setFailed(true)
      }
    }
    image.onerror = () => {
      if (!cancelled) setFailed(true)
    }
    if (resolvedSrc) image.src = resolvedSrc
    return () => {
      cancelled = true
    }
  }, [resolvedSrc])
  return (
    <>
      <canvas
        ref={canvas}
        className="interrogation-portrait"
        role={leaving ? undefined : 'img'}
        aria-label={leaving ? undefined : `${name}, ${emotion}`}
        aria-hidden={leaving || undefined}
        data-emotion={emotion}
        data-leaving={leaving || undefined}
        hidden={!resolvedSrc || failed}
      />
      {!leaving && (!resolvedSrc || failed) && (
        <p className="interrogation-portrait-fallback">Portrait unavailable for {name}.</p>
      )}
    </>
  )
}
