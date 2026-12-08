# Socket.IO events

Generated from `shared_schemas.game_api`; do not edit by hand.
Payload types are defined in `game-api.schema.json`.
Game rules behind these events: `docs/game-rules.md`.

## Handshake

The client connects with `SocketAuth` as the `auth` option. A refused handshake gives
a `connect_error` whose data is `ConnectRefused`.

## Client → server

Every event is answered with an ack.

| Event | Payload | Ack | Description |
|---|---|---|---|
| `system:ping` | `Ping` | `Pong` | Connectivity check |
| `lobby:select_case` | `SelectCase` | `Ack` | Host picks the case |
| `lobby:start` | `StartGame` | `Ack` | Host starts the game |
| `room:enter` | `EnterRoom` | `Ack` | Move to one of your rooms, or to the station |
| `room:unlock` | `UnlockRoom` | `Ack` | Use a key from your notebook or enter a code |
| `object:inspect` | `InspectObject` | `InspectAck` | Click an object; found clues go to your notebook |
| `board:pin` | `BoardPin` | `Ack` | Pin a clue, suspect or quote (station only) |
| `board:add_note` | `BoardAddNote` | `Ack` | Add a free note |
| `board:edit_note` | `BoardEditNote` | `Ack` | Edit a note |
| `board:move` | `BoardMove` | `Ack` | Move an item |
| `board:connect` | `BoardConnect` | `Ack` | Link two items with a string |
| `board:remove` | `BoardRemove` | `Ack` | Remove an item or a link |
| `interrogation:ask` | `Ask` | `Ack` | Ask a suspect (station only); uses one of the team's questions |
| `accusation:propose` | `AccusationChoices` | `Ack` | Propose the final accusation; not while a removal vote is open |
| `accusation:vote` | `VoteAccusation` | `Ack` | Accept or reject the proposal |
| `removal:propose` | `ProposeRemoval` | `Ack` | Start a vote to remove a player offline for 60 s; not while an accusation vote is open |
| `removal:vote` | `VoteRemoval` | `Ack` | Accept or reject the removal |

## Server → client

| Event | Payload | Description |
|---|---|---|
| `lobby:state` | `LobbyState` | Lobby changed; sent to everyone in it |
| `game:snapshot` | `GameSnapshot` | Full personal state, at start and on reconnect |
| `presence:update` | `PresenceUpdate` | Who is where (top bar) |
| `room:unlocked` | `RoomUnlocked` | A door opened for everyone with access |
| `board:state` | `BoardState` | The whole board, after every change |
| `interrogation:thinking` | `SuspectRef` | A suspect is answering; wait for them |
| `interrogation:answer` | `InterrogationAnswer` | A suspect answered |
| `interrogation:unavailable` | `SuspectUnavailable` | The AI did not answer; the question was not used |
| `accusation:state` | `AccusationState` | Accusation proposed, voted or rejected |
| `game:ended` | `GameResult` | Score, correct answers, reveal and missed clues |
| `game:paused` | `GamePaused` | Fewer than 3 players online; the countdown starts |
| `game:resumed` | `GameResumed` | 3 players online again; the game goes on |
| `game:unsolved` | `UnsolvedResult` | The pause countdown ended: correct answers, reveal and missed clues |
| `removal:state` | `RemovalState` | Removal vote opened, voted, passed, failed or cancelled; a pass also sends new snapshots |
