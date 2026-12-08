import { useId } from 'react'
import type { Player } from '../contracts/game-api'

interface PlayerListProps {
  players: Player[]
  currentUserId?: string
  requiredCount?: number
  isReady?: boolean
  onKick?: (player: Player) => void
  kickUnavailable?: string
}

export function PlayerList({
  players,
  currentUserId,
  requiredCount,
  isReady = false,
  onKick,
  kickUnavailable,
}: PlayerListProps) {
  const kickHintId = useId()

  return (
    <div className="roster-panel">
      <div className="roster-header">
        <div>
          <h2 className="roster-title">Duty Roster</h2>
          <span className="roster-subtitle">The detective task force</span>
        </div>
        <div className="roster-tally">
          <span className="roster-tally-numbers">
            {players.length}
            {requiredCount !== undefined && `/${requiredCount}`}
          </span>
          <span className="roster-tally-label">{isReady ? 'Ready' : 'Registered'}</span>
        </div>
      </div>

      <div className="roster-ledger-rule" />

      <ul className="roster-list" aria-label="Detective list">
        {players.map((player, idx) => {
          const isYou = player.id === currentUserId
          return (
            <li key={player.id} className={`roster-row ${isYou ? 'roster-row-you' : ''}`}>
              <div className="roster-row-left">
                <span className="roster-row-index">0{idx + 1}</span>
                <span
                  className={`presence-pip ${player.connected ? 'presence-pip-on' : 'presence-pip-off'}`}
                  aria-hidden="true"
                />
                <div className="roster-names">
                  <span className="roster-name">
                    {player.name}
                    {isYou && <span className="roster-you-mark"> (You)</span>}
                  </span>
                  <span className="roster-assignment">
                    {player.connected ? 'Online' : 'Offline'}
                  </span>
                </div>
              </div>

              <div className="roster-row-right">
                {player.is_host && <span className="badge-host-stamp">Host</span>}
                {onKick && currentUserId && !isYou && (
                  <button
                    type="button"
                    className="btn-order btn-order-secondary roster-kick"
                    aria-label={`Kick ${player.name}`}
                    aria-describedby={kickUnavailable ? kickHintId : undefined}
                    disabled={Boolean(kickUnavailable)}
                    onClick={() => onKick(player)}
                  >
                    Kick
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>

      {onKick && kickUnavailable && players.some((player) => player.id !== currentUserId) && (
        <p id={kickHintId} className="roster-footer-note">
          {kickUnavailable}
        </p>
      )}
    </div>
  )
}
