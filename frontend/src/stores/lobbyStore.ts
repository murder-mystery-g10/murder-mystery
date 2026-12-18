import { create } from 'zustand'
import type {
  CaseSummary,
  Difficulty,
  LobbySession,
  LobbyState,
  Player,
} from '../contracts/game-api'
import {
  createLobby as apiCreateLobby,
  fetchCases as apiFetchCases,
  joinLobby as apiJoinLobby,
} from '../lib/api'
import { isMockMode } from '../lib/mock'
import {
  connectLobbySocket,
  disconnectLobbySocket,
  emitKickPlayer,
  emitLeaveLobby,
  emitSelectCase,
  emitStartGame,
  socket,
} from '../lib/socket'

const STORAGE_KEY = 'mm_lobby_session'

function getStoredSession(): LobbySession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as LobbySession) : null
  } catch {
    return null
  }
}

function persistSession(session: LobbySession | null): void {
  try {
    if (session) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    } else {
      sessionStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // sessionStorage not available (e.g. strict privacy mode)
  }
}

export interface LobbyStoreState {
  session: LobbySession | null
  lobby: LobbyState | null
  cases: CaseSummary[]
  isLoading: boolean
  error: string | null
  wasKicked: boolean

  // Actions
  createLobby: (playerName: string) => Promise<void>
  joinLobby: (code: string, playerName: string) => Promise<void>
  loadCases: () => Promise<void>
  selectCase: (caseId: string, difficulty?: Difficulty) => Promise<void>
  kickPlayer: (playerId: string) => Promise<void>
  startGame: () => Promise<void>
  leaveLobby: () => Promise<boolean>
  clearSession: () => void
  resumeLobby: () => void
  clearError: () => void

  // Simulation helpers for mock mode and tests
  simulateAddPlayer: (playerName?: string) => void
  setLobbyState: (state: LobbyState) => void
}

export const useLobbyStore = create<LobbyStoreState>()((set, get) => {
  let removeSocketListeners: (() => void) | undefined

  function clearSession(wasKicked = false) {
    removeSocketListeners?.()
    removeSocketListeners = undefined
    disconnectLobbySocket()
    persistSession(null)
    set({
      session: null,
      lobby: null,
      isLoading: false,
      wasKicked,
      error: wasKicked ? 'The host removed you from the lobby.' : null,
    })
  }

  function connectSession(session: LobbySession) {
    removeSocketListeners?.()
    const onState = (lobby: LobbyState) => {
      if (lobby.code === session.lobby_code) set({ lobby })
    }
    const onKicked = () => clearSession(true)
    const onError = (err: Error) =>
      set({ error: `Could not connect to the game server: ${err.message}` })
    const onConnect = () => set({ error: null })
    socket.on('lobby:state', onState)
    socket.on('lobby:kicked', onKicked)
    socket.on('connect_error', onError)
    socket.on('connect', onConnect)
    removeSocketListeners = () => {
      socket.off('lobby:state', onState)
      socket.off('lobby:kicked', onKicked)
      socket.off('connect_error', onError)
      socket.off('connect', onConnect)
    }
    connectLobbySocket({ lobby_code: session.lobby_code, player_token: session.player_token })
  }

  return {
    session: getStoredSession(),
    lobby: null,
    cases: [],
    isLoading: false,
    error: null,
    wasKicked: false,

    createLobby: async (playerName: string) => {
      set({ isLoading: true, error: null, wasKicked: false })
      try {
        const session = await apiCreateLobby({
          player_name: playerName.trim(),
          solo: false,
        })
        persistSession(session)

        const initialPlayer: Player = {
          id: session.player_id,
          name: playerName.trim(),
          is_host: true,
          connected: true,
          location: null,
        }

        const initialLobby: LobbyState = {
          code: session.lobby_code,
          status: 'waiting',
          solo: false,
          players: [initialPlayer],
          case: null,
        }

        set({
          session,
          lobby: initialLobby,
          isLoading: false,
        })

        // Mock sessions are fake, so there is no server to connect to.
        if (!isMockMode()) {
          connectSession(session)
        }

        // Fetch available cases
        await get().loadCases()
      } catch (err: unknown) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Could not create the lobby.',
        })
        throw err
      }
    },

    joinLobby: async (code: string, playerName: string) => {
      set({ isLoading: true, error: null, wasKicked: false })
      const normalizedCode = code.trim().toUpperCase()

      try {
        const session = await apiJoinLobby(normalizedCode, {
          player_name: playerName.trim(),
        })
        persistSession(session)

        const initialPlayer: Player = {
          id: session.player_id,
          name: playerName.trim(),
          is_host: false,
          connected: true,
          location: null,
        }

        const initialLobby: LobbyState = {
          code: normalizedCode,
          status: 'waiting',
          solo: false,
          // The real roster arrives with the server's lobby:state; mock mode fakes a host.
          players: isMockMode()
            ? [
                {
                  id: 'host_player_1',
                  name: 'Inspector Vasile',
                  is_host: true,
                  connected: true,
                  location: null,
                },
                initialPlayer,
              ]
            : [initialPlayer],
          case: null,
        }

        set({
          session,
          lobby: initialLobby,
          isLoading: false,
        })

        // Mock sessions are fake, so there is no server to connect to.
        if (!isMockMode()) {
          connectSession(session)
        }

        // Fetch available cases
        await get().loadCases()
      } catch (err: unknown) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Could not join the lobby.',
        })
        throw err
      }
    },

    loadCases: async () => {
      const { session } = get()
      try {
        const cases = await apiFetchCases()
        set({ cases })
      } catch (err: unknown) {
        if (get().session !== session) return
        set({
          error: err instanceof Error ? err.message : 'Could not load the case library.',
        })
      }
    },

    selectCase: async (caseId, difficulty = get().lobby?.difficulty ?? 'normal') => {
      const { lobby, cases, session, isLoading } = get()
      if (lobby?.status !== 'waiting' || isLoading) return
      if (!lobby.players.some((player) => player.id === session?.player_id && player.is_host))
        return

      const chosenCase = cases.find((c) => c.case_id === caseId) ?? null
      set({ isLoading: true, error: null })

      const ack = await emitSelectCase({ case_id: caseId, difficulty })
      if (get().session !== session) return
      if (!ack.ok) {
        set({ isLoading: false, error: ack.error ?? 'Could not select the case.' })
        return
      }

      if (isMockMode()) {
        set({ lobby: { ...lobby, case: chosenCase, difficulty } })
      }
      set({ isLoading: false })
    },

    kickPlayer: async (playerId) => {
      const { lobby, session, isLoading } = get()
      if (lobby?.status !== 'waiting' || !session || isLoading || playerId === session.player_id)
        return
      if (!lobby.players.some((player) => player.id === session.player_id && player.is_host)) return
      if (!lobby.players.some((player) => player.id === playerId)) return

      set({ isLoading: true, error: null })
      const ack = await emitKickPlayer({ player: playerId })
      if (get().session !== session) return
      if (!ack.ok) {
        set({ isLoading: false, error: ack.error ?? 'Could not remove the player.' })
        return
      }
      if (isMockMode()) {
        set({
          lobby: { ...lobby, players: lobby.players.filter((player) => player.id !== playerId) },
        })
      }
      set({ isLoading: false })
    },

    startGame: async () => {
      const { lobby, session, isLoading } = get()
      if (!lobby || isLoading) return

      set({ isLoading: true, error: null })
      try {
        const ack = await emitStartGame({})
        if (get().session !== session) return
        if (!ack.ok) {
          throw new Error(ack.error ?? 'Could not start the game.')
        }

        // Update local lobby status to playing
        set((state) => ({
          isLoading: false,
          lobby: state.lobby ? { ...state.lobby, status: 'playing' } : null,
        }))
      } catch (err: unknown) {
        if (get().session !== session) return
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Could not start the game.',
        })
      }
    },

    resumeLobby: () => {
      const session = get().session
      if (!session || isMockMode()) return
      set({ error: null })
      // Reuse the saved identity. The server authenticates it, joins its lobby,
      // and sends lobby:state plus game:snapshot for a running game.
      connectSession(session)
    },

    leaveLobby: async () => {
      const { lobby, session, isLoading } = get()
      if (isLoading) return false
      if (lobby?.status === 'waiting' && !isMockMode()) {
        set({ isLoading: true, error: null })
        const ack = await emitLeaveLobby()
        if (get().session !== session) return false
        if (!ack.ok) {
          set({ isLoading: false, error: ack.error ?? 'Could not leave the lobby.' })
          return false
        }
      }
      clearSession()
      return true
    },

    clearSession: () => clearSession(),
    clearError: () => set({ error: null, wasKicked: false }),

    setLobbyState: (lobby: LobbyState) => set({ lobby }),

    simulateAddPlayer: (playerName?: string) => {
      const { lobby } = get()
      if (!lobby) return

      const maxPlayers = lobby.case?.player_count ?? 4
      if (lobby.players.length >= maxPlayers) return

      const count = lobby.players.length + 1
      const defaultNames = [
        'Inspector Tudor',
        'Detective Andrei',
        'Superintendent Radu',
        'Officer Ileana',
        'Sergeant Matei',
      ]
      const name =
        playerName ?? defaultNames[(count - 2) % defaultNames.length] ?? `Detective #${count}`
      const newPlayer: Player = {
        id: `sim_player_${Date.now()}_${count}`,
        name,
        is_host: false,
        connected: true,
        location: null,
      }

      set((state) => ({
        lobby: state.lobby
          ? {
              ...state.lobby,
              players: [...state.lobby.players, newPlayer],
            }
          : null,
      }))
    },
  }
})

/** Helper hook to check if current player is host */
export function useIsHost(): boolean {
  const session = useLobbyStore((s) => s.session)
  const players = useLobbyStore((s) => s.lobby?.players)
  if (!session || !players) return false
  const current = players.find((p) => p.id === session.player_id)
  return current?.is_host ?? false
}

/** Helper hook to check if game can be started */
export function useCanStartGame(): { canStart: boolean; reason: string | null } {
  const lobby = useLobbyStore((s) => s.lobby)
  if (!lobby) {
    return { canStart: false, reason: 'There is no active lobby.' }
  }
  if (!lobby.case) {
    return { canStart: false, reason: 'Choose a case before starting.' }
  }
  const needed = lobby.case.player_count
  const current = lobby.players.length
  if (current < needed) {
    return {
      canStart: false,
      reason: `This case needs ${needed} detectives (${current}/${needed} present).`,
    }
  }
  return { canStart: true, reason: null }
}
