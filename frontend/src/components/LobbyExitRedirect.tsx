import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { useLobbyStore } from '../stores/lobbyStore'

export function LobbyExitRedirect() {
  const wasKicked = useLobbyStore((s) => s.wasKicked)
  const { pathname } = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (!wasKicked) return
    if (pathname !== '/') {
      void navigate('/', { replace: true })
    } else {
      useLobbyStore.setState({ wasKicked: false })
    }
  }, [wasKicked, pathname, navigate])

  return <Outlet />
}
