import { useEffect, useState } from 'react'
import type { Emotion } from '../contracts/game-api'
import { SuspectPortrait } from './SuspectPortrait'

/** How long the previous emotion stays on screen while the next one fades in. Matches the CSS. */
export const EMOTION_FADE_MS = 600

interface Layer {
  id: number
  emotion: Emotion
}

interface PortraitStageProps {
  theme: string
  archetype: string
  portrait?: string | null
  emotion: Emotion
  name: string
}

/**
 * A suspect portrait that cross-fades between emotions. The previous emotion stays below the
 * new one for EMOTION_FADE_MS, then is removed. Breathing and the angry shake are CSS only.
 */
export function PortraitStage({ theme, archetype, portrait, emotion, name }: PortraitStageProps) {
  const [layers, setLayers] = useState<Layer[]>([{ id: 0, emotion }])
  const current = layers[layers.length - 1]

  // A new emotion starts a new layer during render, so the fade begins on the same frame.
  if (current.emotion !== emotion) {
    setLayers([current, { id: current.id + 1, emotion }])
  }

  useEffect(() => {
    if (layers.length < 2) return
    const timer = setTimeout(() => setLayers((all) => all.slice(-1)), EMOTION_FADE_MS)
    return () => clearTimeout(timer)
  }, [layers])

  return layers.map((layer, index) => (
    <SuspectPortrait
      key={layer.id}
      theme={theme}
      archetype={archetype}
      portrait={portrait}
      emotion={layer.emotion}
      name={name}
      leaving={index < layers.length - 1}
    />
  ))
}
