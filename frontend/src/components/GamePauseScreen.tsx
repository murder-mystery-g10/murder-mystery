import { useEffect, useRef, useState } from 'react'

interface GamePauseScreenProps {
  endsAt: string
}

function secondsUntil(deadline: number, now: number): number {
  if (!Number.isFinite(deadline)) return 0
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${remainder.toString().padStart(2, '0')}`
}

export function GamePauseScreen({ endsAt }: GamePauseScreenProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const deadline = Date.parse(endsAt)
  const remaining = secondsUntil(deadline, now)

  useEffect(() => {
    const updateTime = () => setNow(Date.now())
    const interval = window.setInterval(updateTime, 1000)
    document.addEventListener('visibilitychange', updateTime)
    headingRef.current?.focus()

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', updateTime)
    }
  }, [endsAt])

  return (
    <section
      className="game-pause-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-title"
    >
      <div className="game-pause-card">
        <span className="casefile-seal">INVESTIGATION ON HOLD</span>
        <h1 id="pause-title" ref={headingRef} tabIndex={-1} className="desk-title">
          The investigation is paused
        </h1>
        <p className="game-pause-message">
          Waiting for at least three detectives to reconnect. The game will resume automatically
          when the server confirms the team is ready.
        </p>
        <div
          className="game-pause-countdown"
          aria-live="off"
          aria-label={`${remaining} seconds remaining`}
        >
          <span className="game-pause-countdown-label">Time until the case ends unsolved</span>
          <strong data-testid="pause-countdown">{formatCountdown(remaining)}</strong>
        </div>
        {remaining === 0 && (
          <p role="status" className="game-pause-waiting">
            Waiting for the server to confirm the final result…
          </p>
        )}
      </div>
    </section>
  )
}
