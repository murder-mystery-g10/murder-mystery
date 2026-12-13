import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import './index.css'
import { LobbyExitRedirect } from './components/LobbyExitRedirect'
import { HomePage } from './pages/HomePage'
import { LobbyPage } from './pages/LobbyPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { StatusPage } from './pages/StatusPage'

const router = createBrowserRouter([
  {
    element: <LobbyExitRedirect />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/lobby/:code', element: <LobbyPage /> },
      { path: '/status', element: <StatusPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
