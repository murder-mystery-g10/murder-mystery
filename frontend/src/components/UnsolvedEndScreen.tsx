import type { UnsolvedResult } from '../contracts/game-api'
import { useThemeAppearance } from '../lib/themeAppearance'
import { useLobbyStore } from '../stores/lobbyStore'

interface UnsolvedEndScreenProps {
  result: UnsolvedResult
}

export function UnsolvedEndScreen({ result }: UnsolvedEndScreenProps) {
  const leaveLobby = useLobbyStore((state) => state.leaveLobby)
  const appearance = useThemeAppearance()

  return (
    <div className="endscreen-container">
      <div className="endscreen-card">
        <header className="endscreen-header">
          <span className="casefile-seal">
            {appearance?.branding.casefileSeal ?? 'INVESTIGATION BUREAU • FINAL REPORT'}
          </span>
          <h1 className="endscreen-title">The investigation ended unsolved</h1>
          <p className="endscreen-subtitle">
            The team did not resume before the server deadline. Here is the full case reveal.
          </p>
        </header>

        <section className="endscreen-section" aria-labelledby="unsolved-reveal-title">
          <h2 id="unsolved-reveal-title" className="endscreen-section-title">
            Case Chronicle • The Full Reveal
          </h2>
          <div className="reveal-chronicle-box">
            {result.reveal.split('\n\n').map((paragraph, index) => (
              <p key={index} className="reveal-paragraph">
                {paragraph}
              </p>
            ))}
          </div>
        </section>

        <section className="endscreen-section" aria-labelledby="unsolved-clues-title">
          <h2 id="unsolved-clues-title" className="endscreen-section-title">
            Evidence Archive •{' '}
            {result.missed_clues.length === 0
              ? 'No Clues Missed'
              : `${result.missed_clues.length} Overlooked Clues`}
          </h2>
          {result.missed_clues.length > 0 && (
            <div className="missed-clues-grid">
              {result.missed_clues.map((clue) => (
                <article key={clue.id} className="missed-clue-card">
                  <div className="missed-clue-header">
                    <span className="missed-clue-room">ROOM: {clue.room.toUpperCase()}</span>
                    <span className="missed-clue-id">{clue.id}</span>
                  </div>
                  <h3 className="missed-clue-title">{clue.title}</h3>
                  <p className="missed-clue-desc">{clue.text}</p>
                </article>
              ))}
            </div>
          )}
        </section>

        <footer className="endscreen-footer">
          <button type="button" className="btn-order btn-order-primary" onClick={leaveLobby}>
            ← Return to Police Bureau Registry
          </button>
        </footer>
      </div>
    </div>
  )
}
