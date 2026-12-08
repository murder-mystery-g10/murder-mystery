# Game rules: disconnect, pause, reconnect and room redistribution

Game rules every disconnect-related issue follows.

## Rules

1. Minimum 3 players per game, maximum 6. The lobby cannot start with fewer than 3.
2. Grace period: a player who drops (refresh, network) shows as offline. For the first 60 s
   nothing else happens; they can reconnect and continue exactly where they were (same rooms,
   same notebook).
3. Removal vote: after 60 s offline, any online player can start a vote "Remove X and share
   their rooms?". Majority of the online players decides. Until the vote passes, X can still
   reconnect.
4. After a removal: X can no longer rejoin the game. X's rooms are redistributed among the
   online players so every room has at least one online player. X's notebook clues and keys are
   moved to the shared board, so nothing is lost.
5. Pause: if fewer than 3 players are online, the game pauses (no exploring, no questions, no
   votes) and a 5 min countdown starts. If someone reconnects and there are 3 online again, the
   game resumes. If the countdown ends, the game ends as unsolved and shows the reveal.
6. The scoring timer stops while the game is paused.
7. Host leaves: the host role passes to the next online player (lobby and in game).
8. A removal vote and an accusation vote cannot run at the same time.

## Socket events

The events and payloads are in [contracts/socket-events.md](contracts/socket-events.md) and
`contracts/game-api.schema.json`.

| Rule | Events and fields |
|---|---|
| 2 | `connected`, `offline_since` in `lobby:state` and `presence:update`; `game:snapshot` on reconnect |
| 3 | `removal:propose`, `removal:vote`, `removal:state` |
| 4 | `removed` on the player; refused handshake with `ConnectRefused` reason `removed`; new `game:snapshot` for everyone |
| 5 | `pause_ends_at` in `lobby:state`, set only while paused; `game:paused`, `game:resumed`, `game:unsolved` |
| 6 | `elapsed_seconds` without the paused time |
| 7 | `is_host` in `lobby:state` and `presence:update` |
| 8 | the ack of `removal:propose` and `accusation:propose` |
