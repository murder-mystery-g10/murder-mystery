import { Link, useNavigate } from 'react-router'
import { isMockMode } from '../lib/mock'
import { useSoundStore } from '../lib/sound'
import { useLobbyStore } from '../stores/lobbyStore'
import { useThemeAppearance } from '../lib/themeAppearance'
import { CaseFileLauncher } from './CaseFileLauncher'

export function Navbar() {
  const lobby = useLobbyStore((s) => s.lobby)
  const leaveLobby = useLobbyStore((s) => s.leaveLobby)
  const isLoading = useLobbyStore((s) => s.isLoading)
  const navigate = useNavigate()
  const appearance = useThemeAppearance()
  const muted = useSoundStore((s) => s.muted)
  const toggleMuted = useSoundStore((s) => s.toggleMuted)

  async function handleLeave() {
    if (await leaveLobby()) void navigate('/', { replace: true })
  }

  return (
    <header className="navbar">
      <div className="navbar-content">
        <Link to="/" className="navbar-brand">
          <span className="navbar-monogram">✦</span>
          <div className="navbar-titles">
            <span className="navbar-main-title">
              {appearance?.branding.title ?? 'INVESTIGATION BUREAU'}
            </span>
            <span className="navbar-sub-title">
              {appearance?.branding.subtitle ?? 'Shared Detective Workspace'}
            </span>
          </div>
        </Link>

        <div className="navbar-actions">
          {isMockMode() && (
            <span className="dispatch-badge-mock" title="Local mode with simulated data">
              Archive Mode (Mock)
            </span>
          )}

          <button
            type="button"
            className="btn-text-action"
            onClick={toggleMuted}
            title={muted ? 'Turn the game sounds on' : 'Mute the game sounds'}
          >
            {muted ? 'Sound: off' : 'Sound: on'}
          </button>

          <CaseFileLauncher />

          {lobby?.status === 'waiting' && (
            <button
              type="button"
              className="btn-text-action"
              onClick={handleLeave}
              disabled={isLoading}
              title="Leave the current investigation lobby"
            >
              Leave lobby
            </button>
          )}

          <Link to="/status" className="nav-link" title="Technical status of the services">
            System Status
          </Link>
        </div>
      </div>
    </header>
  )
}
