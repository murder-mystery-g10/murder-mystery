import { create } from 'zustand'
import type {
  AccusationChoices,
  AccusationProposal,
  Ack,
  Ask,
  Briefing,
  BoardAddNote,
  BoardConnect,
  BoardEditNote,
  BoardMove,
  BoardPin,
  BoardRemove,
  GamePaused,
  GameResumed,
  BoardState,
  GameResult,
  GameSnapshot,
  InterrogationAnswer,
  InspectAck,
  UnsolvedResult,
  UnlockRoom,
} from '../contracts/game-api'
import { isMockMode, makeMockSnapshot, mockInspection, mockUnlockRoom } from '../lib/mock'
import {
  emitEnterRoom,
  emitAsk,
  emitBoardAddNote,
  emitBoardConnect,
  emitBoardEditNote,
  emitBoardMove,
  emitBoardPin,
  emitBoardRemove,
  emitInspectObject,
  emitProposeAccusation,
  emitUnlockRoom,
  emitVoteAccusation,
  socket,
} from '../lib/socket'
import { useLobbyStore } from './lobbyStore'

export interface GameStoreState {
  /** The player's full state from the last game:snapshot, or null before the game starts. */
  snapshot: GameSnapshot | null
  /** The case briefing and coroner report from the snapshot. */
  briefing: Briefing | null
  /** Whether the case file is open. Any screen can open it with openCaseFile. */
  caseFileOpen: boolean

  /** Current pending accusation proposal, if any. */
  accusation: AccusationProposal | null
  /** Whether the accusation dialog is open. */
  accusationModalOpen: boolean
  /** Final result when the game ends. */
  gameResult: GameResult | null
  /** Persisted reveal when the pause deadline ends the game unsolved. */
  unsolvedResult: UnsolvedResult | null
  /** Server deadline for the current pause, or null while play is active. */
  pauseEndsAt: string | null
  /** True until the first full snapshot after a transport reconnect arrives. */
  awaitingReconnectSnapshot: boolean
  /** Loading state during accusation submission or voting. */
  isSubmittingAccusation: boolean
  /** Error message from accusation submission or voting. */
  accusationError: string | null

  interrogationStatus: Record<string, { thinking: boolean; error?: string }>
  askQuestion: (request: Ask) => Promise<Ack>
  applySnapshot: (snapshot: GameSnapshot) => void
  applyGamePaused: (event: GamePaused) => void
  applyGameResumed: (_event: GameResumed) => void
  applyUnsolvedResult: (result: UnsolvedResult) => void
  applyBoardState: (board: BoardState) => void
  applyInterrogationAnswer: (answer: InterrogationAnswer) => void
  enterRoom: (room: string) => Promise<Ack>
  unlockRoom: (request: UnlockRoom) => Promise<Ack>
  markRoomUnlocked: (room: string) => void
  inspectObject: (object: string) => Promise<InspectAck>
  pinBoardItem: (request: BoardPin) => Promise<Ack>
  addBoardNote: (request: BoardAddNote) => Promise<Ack>
  editBoardNote: (request: BoardEditNote) => Promise<Ack>
  moveBoardItem: (request: BoardMove) => Promise<Ack>
  connectBoardItems: (request: BoardConnect) => Promise<Ack>
  removeBoardItem: (request: BoardRemove) => Promise<Ack>
  openCaseFile: () => void
  closeCaseFile: () => void
  openAccusationModal: () => void
  closeAccusationModal: () => void
  clearAccusationError: () => void
  dismissGameResult: () => void

  proposeAccusation: (choices: AccusationChoices) => Promise<boolean>
  voteAccusation: (accept: boolean) => Promise<boolean>
  reset: () => void
}

const initialState = {
  interrogationStatus: {},
  snapshot: null,
  briefing: null,
  caseFileOpen: false,
  accusation: null,
  accusationModalOpen: false,
  gameResult: null,
  unsolvedResult: null,
  pauseEndsAt: null,
  awaitingReconnectSnapshot: false,
  isSubmittingAccusation: false,
  accusationError: null,
}

function sameGame(current: GameSnapshot, previous: GameSnapshot) {
  return (
    current.lobby.code === previous.lobby.code &&
    current.started_at === previous.started_at &&
    current.you === previous.you
  )
}

export const useGameStore = create<GameStoreState>()((set, get) => ({
  ...initialState,

  applySnapshot: (snapshot) => {
    const state = get()
    const gameResult = snapshot.unsolved ? null : (snapshot.result ?? state.gameResult)
    const unsolvedResult = snapshot.unsolved ?? state.unsolvedResult
    // The backend currently replays game:paused after a reconnect. A null value in
    // snapshots broadcast during play must not clear an already received deadline.
    const pauseEndsAt = snapshot.unsolved
      ? null
      : state.awaitingReconnectSnapshot
        ? (snapshot.lobby.pause_ends_at ?? null)
        : (snapshot.lobby.pause_ends_at ?? state.pauseEndsAt)
    set({
      snapshot,
      interrogationStatus: {},
      briefing: snapshot.briefing,
      accusation: snapshot.result ? null : (snapshot.accusation ?? null),
      accusationModalOpen: snapshot.result || snapshot.unsolved ? false : state.accusationModalOpen,
      gameResult,
      unsolvedResult,
      pauseEndsAt,
      awaitingReconnectSnapshot: false,
    })
    // The snapshot also carries the lobby, so a player who reconnects mid-game sees it as started.
    useLobbyStore.getState().setLobbyState(snapshot.lobby)
  },

  applyGamePaused: ({ ends_at }) => set({ pauseEndsAt: ends_at, accusationModalOpen: false }),

  applyGameResumed: () => set({ pauseEndsAt: null }),

  applyUnsolvedResult: (result) =>
    set({
      gameResult: null,
      unsolvedResult: result,
      pauseEndsAt: null,
      accusation: null,
      accusationModalOpen: false,
    }),

  applyBoardState: (board) => {
    const snapshot = get().snapshot
    if (snapshot) set({ snapshot: { ...snapshot, board } })
  },

  applyInterrogationAnswer: ({ entry, questions_left }) => {
    const snapshot = get().snapshot
    if (!snapshot) return
    // Entries are immutable. A replay must not restore an older counter or clear
    // the waiting state for a newer question.
    if (
      snapshot.interrogations.some((record) => record.entries.some((item) => item.id === entry.id))
    )
      return

    const interrogations = snapshot.interrogations.map((interrogation) =>
      interrogation.suspect === entry.suspect
        ? {
            ...interrogation,
            questions_left,
            entries: interrogation.entries.some((current) => current.id === entry.id)
              ? interrogation.entries.map((current) => (current.id === entry.id ? entry : current))
              : [...interrogation.entries, entry],
          }
        : interrogation,
    )
    set({
      snapshot: { ...snapshot, interrogations },
      interrogationStatus: {
        ...get().interrogationStatus,
        [entry.suspect]: { thinking: false },
      },
    })
  },

  askQuestion: async (request) => {
    const game = get().snapshot
    if (!game || get().interrogationStatus[request.suspect]?.thinking) return { ok: false }
    const pending = { thinking: true }
    set({ interrogationStatus: { ...get().interrogationStatus, [request.suspect]: pending } })
    const ack = await emitAsk(request)
    const current = get().snapshot
    // Events precede the acknowledgement; preserve their results and later requests.
    if (
      current &&
      sameGame(current, game) &&
      get().interrogationStatus[request.suspect] === pending
    ) {
      set({
        interrogationStatus: {
          ...get().interrogationStatus,
          [request.suspect]: {
            thinking: false,
            error: ack.ok ? undefined : (ack.error ?? 'Could not ask the question.'),
          },
        },
      })
    }
    return ack
  },

  enterRoom: async (room) => {
    const game = get().snapshot
    if (!game) return { ok: false }

    const ack = await emitEnterRoom({ room })
    if (ack.ok) {
      const current = get().snapshot
      // A newer presence event or snapshot takes precedence over this acknowledgment.
      if (current && sameGame(current, game) && current.lobby.players === game.lobby.players) {
        const players = current.lobby.players.map((player) =>
          player.id === current.you ? { ...player, location: room } : player,
        )
        set({ snapshot: { ...current, lobby: { ...current.lobby, players } } })
      }
    }
    return ack
  },

  unlockRoom: async (request) => {
    const game = get().snapshot
    if (!game) return { ok: false }

    const ack = isMockMode()
      ? mockUnlockRoom(request, game.notebook)
      : await emitUnlockRoom(request)
    const current = get().snapshot
    if (ack.ok && current && sameGame(current, game)) get().markRoomUnlocked(request.room)
    return ack
  },

  markRoomUnlocked: (id) => {
    const snapshot = get().snapshot
    const room = snapshot?.rooms.find((room) => room.room === id)
    if (!snapshot || !room?.yours || room.unlocked) return

    const rooms = snapshot.rooms.map((entry) =>
      entry === room ? { ...entry, unlocked: true } : entry,
    )
    set({ snapshot: { ...snapshot, rooms } })
  },

  inspectObject: async (object) => {
    const game = get().snapshot
    if (!game) return { ok: false }

    const ack = isMockMode()
      ? mockInspection(object, game.you)
      : await emitInspectObject({ object })
    const current = get().snapshot
    if (ack.ok && ack.clues?.length && current && sameGame(current, game)) {
      const notebook = new Map(current.notebook.map((clue) => [clue.id, clue]))
      for (const clue of ack.clues) notebook.set(clue.id, clue)
      set({ snapshot: { ...current, notebook: [...notebook.values()] } })
    }
    return ack
  },

  pinBoardItem: (request) => emitBoardPin(request),
  addBoardNote: (request) => emitBoardAddNote(request),
  editBoardNote: (request) => emitBoardEditNote(request),
  moveBoardItem: (request) => emitBoardMove(request),
  connectBoardItems: (request) => emitBoardConnect(request),
  removeBoardItem: (request) => emitBoardRemove(request),

  // Nothing to show before the briefing arrives.
  openCaseFile: () => set((state) => ({ caseFileOpen: state.briefing !== null })),

  closeCaseFile: () => set({ caseFileOpen: false }),

  openAccusationModal: () => set({ accusationModalOpen: true, accusationError: null }),
  closeAccusationModal: () => set({ accusationModalOpen: false, accusationError: null }),
  clearAccusationError: () => set({ accusationError: null }),
  dismissGameResult: () => set({ gameResult: null }),

  proposeAccusation: async (choices) => {
    set({ isSubmittingAccusation: true, accusationError: null })
    try {
      const ack = await emitProposeAccusation(choices)
      if (!ack.ok) {
        set({ accusationError: ack.error ?? 'Failed to propose accusation.' })
        return false
      }
      return true
    } catch {
      set({ accusationError: 'Failed to propose accusation.' })
      return false
    } finally {
      set({ isSubmittingAccusation: false })
    }
  },

  voteAccusation: async (accept) => {
    const proposalId = get().accusation?.id
    if (!proposalId) return false
    set({ isSubmittingAccusation: true, accusationError: null })
    try {
      const ack = await emitVoteAccusation({ proposal: proposalId, accept })
      if (!ack.ok) {
        set({ accusationError: ack.error ?? 'Failed to submit vote.' })
        return false
      }
      return true
    } catch {
      set({ accusationError: 'Failed to submit vote.' })
      return false
    } finally {
      set({ isSubmittingAccusation: false })
    }
  },

  reset: () => set(initialState),
}))

socket.on('game:snapshot', (snapshot) => {
  useGameStore.getState().applySnapshot(snapshot)
})

socket.on('board:state', (board) => {
  useGameStore.getState().applyBoardState(board)
})

socket.on('interrogation:answer', (answer) => {
  useGameStore.getState().applyInterrogationAnswer(answer)
})

socket.on('interrogation:thinking', ({ suspect }) => {
  const state = useGameStore.getState()
  if (!state.snapshot?.suspects.some((item) => item.id === suspect)) return
  if (!state.interrogationStatus[suspect]?.thinking) {
    useGameStore.setState({
      interrogationStatus: { ...state.interrogationStatus, [suspect]: { thinking: true } },
    })
  }
})
socket.on('interrogation:unavailable', ({ suspect }) => {
  const state = useGameStore.getState()
  if (!state.snapshot?.suspects.some((item) => item.id === suspect)) return
  useGameStore.setState({
    interrogationStatus: {
      ...state.interrogationStatus,
      [suspect]: { thinking: false, error: 'The suspect refuses to talk right now.' },
    },
  })
})
socket.on('disconnect', () => {
  const state = useGameStore.getState()
  useGameStore.setState({
    awaitingReconnectSnapshot: true,
    interrogationStatus: Object.fromEntries(
      Object.entries(state.interrogationStatus).map(([id, status]) => [
        id,
        {
          thinking: false,
          error: status.thinking
            ? 'Connection lost. Reconnect to restore interview history.'
            : status.error,
        },
      ]),
    ),
  })
})

socket.on('presence:update', ({ players }) => {
  const { snapshot } = useGameStore.getState()
  if (snapshot && players.some((player) => player.id === snapshot.you)) {
    useGameStore.setState({ snapshot: { ...snapshot, lobby: { ...snapshot.lobby, players } } })
  }
})

socket.on('room:unlocked', ({ room }) => {
  useGameStore.getState().markRoomUnlocked(room)
})

socket.on('accusation:state', ({ proposal }) => {
  useGameStore.setState({
    accusation: proposal,
    // Automatically open the dialog if there's an active proposal so all detectives can review and vote
    accusationModalOpen: proposal !== null ? true : useGameStore.getState().accusationModalOpen,
  })
})

socket.on('game:ended', (result) => {
  useGameStore.setState({
    gameResult: result,
    pauseEndsAt: null,
    accusationModalOpen: false,
    accusation: null,
  })
})

socket.on('game:paused', (event) => {
  useGameStore.getState().applyGamePaused(event)
})

socket.on('game:resumed', (event) => {
  useGameStore.getState().applyGameResumed(event)
})

socket.on('game:unsolved', (result) => {
  useGameStore.getState().applyUnsolvedResult(result)
})

useLobbyStore.subscribe((lobbyState, previous) => {
  // Leaving the lobby ends the game for this player.
  if (previous.session && !lobbyState.session) {
    useGameStore.getState().reset()
    return
  }
  // Seed a playable room preview when mock mode starts without a server snapshot.
  if (
    isMockMode() &&
    lobbyState.session &&
    lobbyState.lobby?.status === 'playing' &&
    useGameStore.getState().snapshot === null
  ) {
    useGameStore
      .getState()
      .applySnapshot(makeMockSnapshot(lobbyState.lobby, lobbyState.session.player_id))
  }
})
