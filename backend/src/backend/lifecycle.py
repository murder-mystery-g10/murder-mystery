"""Persistent disconnect, room-sharing and pause lifecycle for an active game."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend import accusation, exploration
from backend.models import BoardItem, CaseRecord, FoundClue, Lobby, Player, UnlockedRoom
from shared_schemas.game_api import BoardItemKind, LobbyStatus

DISCONNECT_GRACE = timedelta(seconds=60)
PAUSE_DURATION = timedelta(minutes=5)
MIN_ONLINE_PLAYERS = 3


def elapsed_seconds(lobby: Lobby, now: datetime | None = None) -> int:
    """Game time excluding completed pauses and the currently-running pause."""
    if lobby.started_at is None:
        return 0
    now = now or datetime.now(UTC)
    paused = lobby.total_paused_seconds or 0
    if lobby.paused_at is not None:
        paused += max(0, int((now - lobby.paused_at).total_seconds()))
    return max(0, int((now - lobby.started_at).total_seconds()) - paused)


async def sync_presence(
    db: AsyncSession,
    lobby: Lobby,
    connected: set[uuid.UUID],
    now: datetime | None = None,
) -> str | None:
    """Persist online/offline transitions, transfer host, and pause/resume as needed.

    Returns ``paused`` or ``resumed`` when the pause state changes.
    """
    now = now or datetime.now(UTC)
    players = list(
        await db.scalars(
            select(Player).where(Player.lobby_id == lobby.id).order_by(Player.joined_at, Player.id)
        )
    )
    for player in players:
        if player.id in connected:
            if (
                player.offline_since is not None
                and not player.rooms_shared
                and now - player.offline_since >= DISCONNECT_GRACE
            ):
                await _share_player_rooms(db, player)
            player.offline_since = None
        elif lobby.status == LobbyStatus.PLAYING and player.offline_since is None:
            player.offline_since = now

    host = next((player for player in players if player.is_host), None)
    if lobby.status == LobbyStatus.PLAYING and host is not None and host.id not in connected:
        successor = next((player for player in players if player.id in connected), None)
        if successor is not None:
            host.is_host = False
            successor.is_host = True

    if lobby.status != LobbyStatus.PLAYING or lobby.solo:
        return None

    online_count = sum(player.id in connected for player in players)
    if lobby.paused_at is None and online_count < MIN_ONLINE_PLAYERS:
        lobby.paused_at = now
        lobby.pause_ends_at = now + PAUSE_DURATION
        return "paused"
    if (
        lobby.paused_at is not None
        and lobby.pause_ends_at is not None
        and lobby.pause_ends_at <= now
    ):
        # The deadline wins over a late reconnect; the worker will persist the unsolved result.
        return None
    if lobby.paused_at is not None and online_count >= MIN_ONLINE_PLAYERS:
        lobby.total_paused_seconds = (lobby.total_paused_seconds or 0) + max(
            0, int((now - lobby.paused_at).total_seconds())
        )
        lobby.paused_at = None
        lobby.pause_ends_at = None
        return "resumed"
    return None


async def _share_player_rooms(db: AsyncSession, player: Player) -> None:
    """Put all of an offline player's notebook clues onto the shared investigation board."""
    player.rooms_shared = True
    game_lobby = await db.get(Lobby, player.lobby_id)
    record = (
        await db.get(CaseRecord, game_lobby.case_id)
        if game_lobby and game_lobby.case_id
        else None
    )
    if record is not None and game_lobby is not None:
        case = record.game_case()
        if game_lobby.solo:
            owned_rooms = {room.room for room in case.rooms}
        else:
            slot = next((item for item in case.players if item.id == player.slot), None)
            owned_rooms = set(slot.rooms) if slot else set()
        already_open = set(
            await db.scalars(
                select(UnlockedRoom.room).where(UnlockedRoom.lobby_id == player.lobby_id)
            )
        )
        for room in case.rooms:
            if room.room in owned_rooms and room.lock is not None and room.room not in already_open:
                db.add(
                    UnlockedRoom(
                        lobby_id=player.lobby_id, room=room.room, unlocked_by=player.id
                    )
                )
    clue_ids = list(
        await db.scalars(
            select(FoundClue.clue_id)
            .where(FoundClue.lobby_id == player.lobby_id, FoundClue.player_id == player.id)
            .order_by(FoundClue.found_at)
        )
    )
    existing = (
        set(
            await db.scalars(
                select(BoardItem.ref).where(
                    BoardItem.lobby_id == player.lobby_id,
                    BoardItem.kind == BoardItemKind.CLUE,
                    BoardItem.ref.in_(clue_ids),
                )
            )
        )
        if clue_ids
        else set()
    )
    for index, clue_id in enumerate(clue_ids):
        if clue_id in existing:
            continue
        # Board coordinates are normalized; distribute auto-pinned clues in a readable grid.
        db.add(
            BoardItem(
                lobby_id=player.lobby_id,
                kind=BoardItemKind.CLUE,
                ref=clue_id,
                x=0.05 + (index % 5) * 0.18,
                y=0.05 + (index // 5) * 0.16,
                added_by=player.id,
            )
        )


async def _finish_unsolved(db: AsyncSession, lobby: Lobby, now: datetime) -> dict | None:
    """Persist the reveal when a five-minute pause expires."""
    if lobby.status != LobbyStatus.PLAYING or lobby.pause_ends_at is None:
        return None
    if lobby.pause_ends_at > now:
        return None
    record = await db.get(CaseRecord, lobby.case_id) if lobby.case_id else None
    if record is None:
        return None
    case = record.game_case()
    found = set(await db.scalars(select(FoundClue.clue_id).where(FoundClue.lobby_id == lobby.id)))
    missed = accusation.missed_clues(case, found)
    correct = {
        "culprit": case.truth.culprit,
        "motive": case.accusation.correct_motive,
        "method": case.accusation.correct_method,
    }
    result = {
        "correct": correct,
        "reveal": case.reveal,
        "missed_clues": [item.model_dump(mode="json") for item in missed],
        "elapsed_seconds": elapsed_seconds(lobby, lobby.pause_ends_at),
    }
    lobby.unsolved_result = result
    lobby.status = LobbyStatus.FINISHED
    lobby.ended_at = now
    return result


async def process_deadlines(
    db: AsyncSession, connected: set[uuid.UUID], now: datetime | None = None
) -> tuple[set[uuid.UUID], list[tuple[uuid.UUID, dict]]]:
    """Process expired 60-second grace periods and five-minute pause deadlines."""
    now = now or datetime.now(UTC)
    changed_lobbies: set[uuid.UUID] = set()
    expired = await db.scalars(
        select(Player)
        .join(Lobby, Lobby.id == Player.lobby_id)
        .where(
            Lobby.status == LobbyStatus.PLAYING,
            Player.offline_since.is_not(None),
            Player.offline_since <= now - DISCONNECT_GRACE,
            Player.rooms_shared.is_(False),
        )
    )
    for player in expired:
        await _share_player_rooms(db, player)
        changed_lobbies.add(player.lobby_id)

    unsolved: list[tuple[uuid.UUID, dict]] = []
    paused = await db.scalars(
        select(Lobby)
        .where(
            Lobby.status == LobbyStatus.PLAYING,
            Lobby.pause_ends_at.is_not(None),
            Lobby.pause_ends_at <= now,
        )
        .with_for_update()
    )
    for game_lobby in paused:
        result = await _finish_unsolved(db, game_lobby, now)
        if result is not None:
            unsolved.append((game_lobby.id, result))
    return changed_lobbies, unsolved
