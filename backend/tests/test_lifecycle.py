"""Pure lifecycle rules that do not require a running PostgreSQL instance."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
import uuid

import pytest

from backend import exploration, lifecycle
from backend.models import BoardItem, Lobby, Player, UnlockedRoom
from shared_schemas.case import Case
from shared_schemas.game_api import LobbyStatus

CASE_FILE = Path(__file__).parents[2] / "cases" / "vornicu_1926.json"


def _case() -> Case:
    return Case.model_validate(json.loads(CASE_FILE.read_text(encoding="utf-8")))


def test_elapsed_time_excludes_completed_and_current_pause() -> None:
    started = datetime(2026, 12, 1, 10, tzinfo=UTC)
    now = started + timedelta(minutes=20)
    lobby = SimpleNamespace(
        started_at=started,
        total_paused_seconds=5 * 60,
        paused_at=started + timedelta(minutes=12),
    )
    assert lifecycle.elapsed_seconds(lobby, now) == 7 * 60


def test_elapsed_time_without_pause_is_wall_clock_time() -> None:
    started = datetime(2026, 12, 1, 10, tzinfo=UTC)
    lobby = SimpleNamespace(started_at=started, total_paused_seconds=0, paused_at=None)
    assert lifecycle.elapsed_seconds(lobby, started + timedelta(minutes=7, seconds=9)) == 429


def test_paused_game_rejects_gameplay_actions_but_can_be_read() -> None:
    paused = Lobby(
        status=LobbyStatus.PLAYING,
        case_id="vornicu_1926",
        paused_at=datetime.now(UTC),
    )
    with pytest.raises(exploration.ExplorationError, match="paused"):
        exploration.check_in_progress(paused)
    exploration.check_in_progress(paused, finished=True)


def test_shared_rooms_are_added_to_every_players_access() -> None:
    case = _case()
    lobby = Lobby(status=LobbyStatus.PLAYING, case_id="vornicu_1926", solo=False)
    shared = {case.players[1].rooms[0]}
    game = exploration.Game(lobby=lobby, case=case, shared_rooms=shared)
    player = Player(id=uuid.uuid4(), slot=case.players[0].id)
    assert shared <= exploration.player_rooms(game, player)
    assert set(case.players[0].rooms) <= exploration.player_rooms(game, player)


def test_disconnect_and_pause_thresholds_match_issue() -> None:
    assert lifecycle.DISCONNECT_GRACE == timedelta(seconds=60)
    assert lifecycle.PAUSE_DURATION == timedelta(minutes=5)
    assert lifecycle.MIN_ONLINE_PLAYERS == 3


class _Scalars(list):
    """Minimal SQLAlchemy scalar-result stand-in for lifecycle unit tests."""


class _PresenceDB:
    def __init__(self, players):
        self.players = players

    async def scalars(self, _statement):
        return _Scalars(self.players)


def _players(count: int) -> list[Player]:
    base = datetime(2026, 12, 1, 10, tzinfo=UTC)
    return [
        Player(id=uuid.uuid4(), is_host=index == 0, joined_at=base + timedelta(seconds=index))
        for index in range(count)
    ]


def test_disconnect_below_three_online_pauses_for_five_minutes() -> None:
    players = _players(4)
    now = datetime(2026, 12, 1, 10, tzinfo=UTC)
    lobby = Lobby(id=uuid.uuid4(), status=LobbyStatus.PLAYING, solo=False)

    transition = asyncio.run(
        lifecycle.sync_presence(
            _PresenceDB(players), lobby, {players[0].id, players[1].id}, now
        )
    )

    assert transition == "paused"
    assert lobby.paused_at == now
    assert lobby.pause_ends_at == now + timedelta(minutes=5)
    assert players[2].offline_since == now
    assert players[3].offline_since == now


def test_three_online_resumes_and_accumulates_paused_time() -> None:
    players = _players(4)
    now = datetime(2026, 12, 1, 10, 2, tzinfo=UTC)
    lobby = Lobby(
        id=uuid.uuid4(),
        status=LobbyStatus.PLAYING,
        solo=False,
        paused_at=now - timedelta(minutes=2),
        pause_ends_at=now + timedelta(minutes=3),
        total_paused_seconds=30,
    )

    transition = asyncio.run(
        lifecycle.sync_presence(
            _PresenceDB(players), lobby, {player.id for player in players[:3]}, now
        )
    )

    assert transition == "resumed"
    assert lobby.total_paused_seconds == 150
    assert lobby.paused_at is None
    assert lobby.pause_ends_at is None


def test_host_transfers_to_first_online_player_in_join_order() -> None:
    players = _players(4)
    lobby = Lobby(id=uuid.uuid4(), status=LobbyStatus.PLAYING, solo=False)
    online = {player.id for player in players[1:]}

    asyncio.run(lifecycle.sync_presence(_PresenceDB(players), lobby, online))

    assert not players[0].is_host
    assert players[1].is_host
    assert sum(player.is_host for player in players) == 1


def test_reconnecting_player_keeps_rooms_shared() -> None:
    player = _players(1)[0]
    player.rooms_shared = True
    player.offline_since = datetime(2026, 12, 1, 10, tzinfo=UTC)
    lobby = Lobby(id=uuid.uuid4(), status=LobbyStatus.PLAYING, solo=False)

    asyncio.run(lifecycle.sync_presence(_PresenceDB([player]), lobby, {player.id}))

    assert player.offline_since is None
    assert player.rooms_shared is True


def test_pause_deadline_finishes_unsolved_and_persists_reveal() -> None:
    case = _case()
    record = SimpleNamespace(game_case=lambda: case)

    class _ResultDB:
        async def get(self, _model, _key):
            return record

        async def scalars(self, _statement):
            return _Scalars()

    started = datetime(2026, 12, 1, 10, tzinfo=UTC)
    deadline = started + timedelta(minutes=8)
    lobby = Lobby(
        id=uuid.uuid4(),
        status=LobbyStatus.PLAYING,
        case_id="vornicu_1926",
        started_at=started,
        paused_at=started + timedelta(minutes=3),
        pause_ends_at=deadline,
        total_paused_seconds=0,
    )

    result = asyncio.run(lifecycle._finish_unsolved(_ResultDB(), lobby, deadline))

    assert result is not None
    assert result["correct"] == {
        "culprit": case.truth.culprit,
        "motive": case.accusation.correct_motive,
        "method": case.accusation.correct_method,
    }
    assert result["reveal"] == case.reveal
    assert result["elapsed_seconds"] == 180
    assert lobby.status == LobbyStatus.FINISHED
    assert lobby.unsolved_result == result


def test_sharing_after_grace_opens_rooms_and_pins_notebook_clues() -> None:
    case = _case()
    lobby_id = uuid.uuid4()
    player = Player(id=uuid.uuid4(), lobby_id=lobby_id, slot="J1", rooms_shared=False)
    game_lobby = Lobby(id=lobby_id, status=LobbyStatus.PLAYING, case_id="vornicu_1926")
    record = SimpleNamespace(game_case=lambda: case)

    class _ShareDB:
        def __init__(self):
            self.scalar_calls = 0
            self.added = []

        async def get(self, model, _key):
            return game_lobby if model is Lobby else record

        async def scalars(self, _statement):
            self.scalar_calls += 1
            if self.scalar_calls == 1:  # no rooms have been unlocked yet
                return _Scalars()
            if self.scalar_calls == 2:  # the player's notebook
                return _Scalars(["B5"])
            return _Scalars()  # clue is not already on the board

        def add(self, row):
            self.added.append(row)

    db = _ShareDB()
    asyncio.run(lifecycle._share_player_rooms(db, player))

    assert player.rooms_shared is True
    assert any(isinstance(row, UnlockedRoom) for row in db.added)
    board_clues = [row for row in db.added if isinstance(row, BoardItem)]
    assert len(board_clues) == 1
    assert board_clues[0].ref == "B5"


def test_reconnect_after_grace_does_not_cancel_room_sharing(monkeypatch) -> None:
    player = _players(1)[0]
    now = datetime(2026, 12, 1, 10, tzinfo=UTC)
    player.offline_since = now - timedelta(seconds=61)
    lobby = Lobby(id=uuid.uuid4(), status=LobbyStatus.PLAYING, solo=False)
    shared = []

    async def share(_db, target):
        target.rooms_shared = True
        shared.append(target.id)

    monkeypatch.setattr(lifecycle, "_share_player_rooms", share)
    asyncio.run(lifecycle.sync_presence(_PresenceDB([player]), lobby, {player.id}, now))

    assert shared == [player.id]
    assert player.offline_since is None
    assert player.rooms_shared is True


def test_reconnect_after_pause_deadline_cannot_resume_game() -> None:
    players = _players(4)
    now = datetime(2026, 12, 1, 10, 5, tzinfo=UTC)
    lobby = Lobby(
        id=uuid.uuid4(),
        status=LobbyStatus.PLAYING,
        solo=False,
        paused_at=now - timedelta(minutes=5),
        pause_ends_at=now,
        total_paused_seconds=0,
    )

    transition = asyncio.run(
        lifecycle.sync_presence(
            _PresenceDB(players), lobby, {player.id for player in players[:3]}, now
        )
    )

    assert transition is None
    assert lobby.paused_at is not None
    assert lobby.pause_ends_at == now
