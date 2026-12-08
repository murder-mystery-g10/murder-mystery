import { isMockMode } from './mock'

export const KICK_UNAVAILABLE = 'Removing players is unavailable on the game server.'

export function canRequestLobbyKick(): boolean {
  return isMockMode()
}

/** Frontend adapter. Wire the approved server request and acknowledgment here. */
export async function requestLobbyKick(playerId: string): Promise<void> {
  if (!canRequestLobbyKick()) throw new Error(KICK_UNAVAILABLE)
  if (!playerId) throw new Error('Choose a player to remove.')
}
