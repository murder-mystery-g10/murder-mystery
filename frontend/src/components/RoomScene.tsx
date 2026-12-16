import type { CSSProperties } from 'react'
import type { MapObject } from '../contracts/theme-map'
import { objectsOfKind } from '../lib/roomArt'

// Fixed positions, so the dust looks the same on every visit and in tests: x, y (%), delay, duration (s).
const DUST_MOTES = [
  [22, 38, 0, 14],
  [31, 52, 3.5, 17],
  [27, 64, 7, 15],
  [38, 44, 1.5, 19],
  [44, 58, 9, 16],
  [35, 30, 5, 18],
  [49, 40, 11, 14],
  [25, 48, 13, 20],
  [41, 68, 2.5, 17],
  [53, 50, 6.5, 15],
  [30, 22, 10, 21],
  [46, 26, 4, 16],
] as const

/** Rain on the windows, a flickering lamp and dust in its light. Decorative only. */
export function RoomAtmosphere({ objects = [] }: { objects?: MapObject[] }) {
  return (
    <div className="room-atmosphere" aria-hidden="true" data-testid="room-atmosphere">
      <div className="room-lamp" />
      <div className="room-dust">
        {DUST_MOTES.map(([x, y, delay, duration]) => (
          <span
            key={`${x}-${y}`}
            style={
              {
                left: `${x}%`,
                top: `${y}%`,
                animationDelay: `${delay}s`,
                animationDuration: `${duration}s`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      {objectsOfKind(objects, 'window').map((window) => (
        <div
          key={window.id}
          className="room-window"
          style={{
            clipPath: `polygon(${window.zone.map(({ x, y }) => `${x}% ${y}%`).join(', ')})`,
          }}
        >
          <div className="room-rain" />
        </div>
      ))}
    </div>
  )
}

interface RoomSceneProps {
  image: string
  title: string
  objects?: MapObject[]
  busy: boolean
  onInspect: (object: MapObject) => void
}

export function RoomScene({ image, title, objects = [], busy, onInspect }: RoomSceneProps) {
  return (
    <div className="room-view-scene" aria-busy={busy}>
      {/* A new element per image: the browser must not keep showing the previous room while the next one loads. */}
      <img key={image} src={image} alt={title} draggable={false} />
      {objects.length > 0 && (
        <svg
          className="room-object-zones"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="group"
          aria-label="Objects to inspect"
        >
          {objects.map((object) => (
            <polygon
              key={object.id}
              className="room-object-zone"
              points={object.zone.map(({ x, y }) => `${x},${y}`).join(' ')}
              role="button"
              tabIndex={0}
              aria-label={object.name}
              aria-haspopup="dialog"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) onInspect(object)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  if (!busy && !event.repeat) onInspect(object)
                }
              }}
            />
          ))}
        </svg>
      )}
      <RoomAtmosphere objects={objects} />
    </div>
  )
}
