# Game rules: lobby and disconnect

Rules for leaving the lobby and for players who drop during a game. Demo 2 stays on the case's
player count (4) plus solo; 3-6 players comes later.

## Rules

1. Lobby: a player can leave (removed from the waiting lobby); the host can kick a player; if the
   host leaves, the next player (join order) becomes host.
2. In game, a player who drops shows as offline; for 60 s nothing else happens and they can come
   back exactly where they were.
3. After 60 s offline, their rooms open automatically to the online players and their notebook
   clues go to the board. No vote.
4. They can always reconnect; their rooms stay shared.
5. Under 3 players online the game pauses (no exploring, questions or votes) with a 5 min
   countdown; back to 3 online resumes it; at 0 the game ends unsolved with the reveal.
6. The scoring timer stops while paused.
7. Host role passes to the next online player in game too.

## Socket events

The events and payloads are in [contracts/socket-events.md](contracts/socket-events.md) and
`contracts/game-api.schema.json`.

| Rule | Events and fields |
|---|---|
| 1 | `lobby:leave`, `lobby:kick`, `lobby:kicked`; `is_host` in `lobby:state` |
| 2 | `connected`, `offline_since` in `lobby:state` and `presence:update`; `game:snapshot` on reconnect |
| 3 | `rooms_shared` on the player; new `game:snapshot` for everyone |
| 4 | `game:snapshot` on reconnect; `rooms_shared` stays true |
| 5 | `pause_ends_at` in `lobby:state`, set only while paused; `game:paused`, `game:resumed`, `game:unsolved` |
| 6 | `elapsed_seconds` without the paused time |
| 7 | `is_host` in `lobby:state` and `presence:update` |
