"""Lobby, game start and snapshot checks that need no database (CI has no Postgres)."""

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest

from backend import accusation, lobby
from backend.models import Accusation as AccusationRow
from backend.models import AccusationVote, InterrogationEntry, Lobby, Player
from backend.sockets import create_socket_server
from shared_schemas.ai_api import Emotion
from shared_schemas.case import Case
from shared_schemas.game_api import (
    BoardState,
    GameSnapshot,
    KickPlayer,
    LeaveLobby,
    LobbyState,
    LobbyStatus,
)

CASE_FILE = Path(__file__).parents[2] / "cases" / "vornicu_1926.json"


def _case() -> Case:
    return Case.model_validate(json.loads(CASE_FILE.read_text(encoding="utf-8")))


def _players(count: int) -> list[Player]:
    return [Player(id=uuid.uuid4(), name=f"P{i}") for i in range(count)]


def _entry(suspect: str) -> InterrogationEntry:
    return InterrogationEntry(
        id=uuid.uuid4(),
        suspect=suspect,
        asked_by=uuid.uuid4(),
        question="Where were you at 22:00?",
        answer="In my room.",
        emotion=Emotion.CALM,
        intensity=0.2,
    )


def _snapshot(case: Case, **overrides: object) -> GameSnapshot:
    arguments: dict = {
        "case": case,
        "lobby": LobbyState(code="ABCD", status=LobbyStatus.PLAYING, solo=False, players=[]),
        "you": uuid.uuid4(),
        "started_at": datetime.now(UTC),
        "rooms": [],
        "found_clue_ids": [],
        "board_state": BoardState(items=[], links=[]),
        "entries": [],
        "accusation": None,
        "votes": [],
    }
    return lobby.build_snapshot(**(arguments | overrides))


def test_lobby_events_are_registered() -> None:
    sio = create_socket_server(cors_origins=[])
    assert set(sio.handlers["/"]) >= {
        "lobby:select_case",
        "lobby:start",
        "lobby:leave",
        "lobby:kick",
    }


def test_players_get_the_case_slots_in_join_order() -> None:
    assert lobby.assign_slots(_case(), _players(4), solo=False) == ["J1", "J2", "J3", "J4"]


@pytest.mark.parametrize("count", [3, 5])
def test_the_game_needs_the_case_player_count(count: int) -> None:
    with pytest.raises(lobby.LobbyError, match="needs 4 players"):
        lobby.assign_slots(_case(), _players(count), solo=False)


def test_solo_mode_skips_the_player_count_and_gives_no_slot() -> None:
    assert lobby.assign_slots(_case(), _players(1), solo=True) == [None]


def test_the_snapshot_never_contains_the_solution() -> None:
    case = _case()
    sent = _snapshot(case).model_dump_json()
    hidden = [
        case.truth.motive,
        case.truth.method,
        case.reveal,
        *(event.event for event in case.truth.timeline),
        *(suspect.secret for suspect in case.suspects if suspect.secret),
        *(clue.proves for clue in case.clues),
    ]
    for text in hidden:
        assert text not in sent
    for key in ("truth", "culprit", "secret", "lies_about", "correct_motive", "correct_method"):
        assert f'"{key}"' not in sent


def test_the_snapshot_has_the_public_case_data() -> None:
    case = _case()
    snapshot = _snapshot(case)
    assert snapshot.theme == case.theme
    assert snapshot.briefing == case.briefing
    assert [card.id for card in snapshot.suspects] == [suspect.id for suspect in case.suspects]
    assert len(snapshot.accusation_options.motive_options) == 4
    assert snapshot.accusation is None
    assert snapshot.result is None


def test_the_notebook_shows_found_clues_with_their_room() -> None:
    case = _case()
    you = uuid.uuid4()
    snapshot = _snapshot(case, you=you, found_clue_ids=["K1"])
    [card] = snapshot.notebook
    assert (card.id, card.room, card.found_by) == ("K1", "kitchen", str(you))


def test_questions_left_count_only_that_suspect() -> None:
    case = _case()
    first, second = case.suspects[0].id, case.suspects[1].id
    snapshot = _snapshot(case, entries=[_entry(first), _entry(first), _entry(second)])
    left = {item.suspect: item.questions_left for item in snapshot.interrogations}
    assert left[first] == case.questions_per_suspect - 2
    assert left[second] == case.questions_per_suspect - 1
    assert len(left) == len(case.suspects)


def test_a_pending_accusation_shows_its_votes() -> None:
    voter = uuid.uuid4()
    accusation = AccusationRow(
        id=uuid.uuid4(), proposed_by=voter, culprit="strat", motive="M1", method="X1"
    )
    votes = [AccusationVote(accusation_id=accusation.id, player_id=voter, accept=True)]
    snapshot = _snapshot(_case(), accusation=accusation, votes=votes)
    assert snapshot.accusation is not None
    assert snapshot.accusation.votes == {str(voter): True}


def test_after_the_end_the_snapshot_has_the_result() -> None:
    case = _case()
    chosen = accusation.correct_choices(case)
    breakdown = accusation.score(case, chosen, 30 * 60, unused=0)
    result = accusation.game_result(case, chosen, breakdown, found=set())
    assert _snapshot(case, result=result).result == result


# --- each player sees only what they may -------------------------------------------------


def test_each_player_snapshot_has_only_their_own_notebook() -> None:
    case = _case()
    ana, dan = uuid.uuid4(), uuid.uuid4()
    for_ana = _snapshot(case, you=ana, found_clue_ids=["K1"])
    for_dan = _snapshot(case, you=dan, found_clue_ids=["B1"])
    assert [card.id for card in for_ana.notebook] == ["K1"]
    assert [card.id for card in for_dan.notebook] == ["B1"]
    k1 = next(clue for clue in case.clues if clue.id == "K1")
    assert k1.player_text not in for_dan.model_dump_json()
    assert (for_ana.you, for_dan.you) == (str(ana), str(dan))


def test_the_snapshot_hides_how_suspects_break_and_how_doors_open() -> None:
    case = _case()
    sent = _snapshot(case).model_dump_json()
    for suspect in case.suspects:
        for lie in suspect.lies_about:
            assert lie not in sent
        for testimony in suspect.testimonies:
            assert testimony.fact not in sent
        for stage in suspect.break_stages:
            assert stage.admits not in sent
    assert "1919" not in sent  # the greenhouse code ("code" itself is the lobby code's key)
    for key in ("break_stages", "testimonies", "lies_about", "evidence_shown", "hint_clues"):
        assert f'"{key}"' not in sent


def test_every_player_sees_the_whole_team_dialogue() -> None:
    case = _case()
    entries = [_entry("victor"), _entry("strat")]
    for you in (uuid.uuid4(), uuid.uuid4()):
        snapshot = _snapshot(case, you=you, entries=entries)
        shown = [entry.id for item in snapshot.interrogations for entry in item.entries]
        assert sorted(shown) == sorted(str(entry.id) for entry in entries)


# --- leaving, kicking and the host role ---------------------------------------------------


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


class FakeDb:
    """Just enough of AsyncSession for the lobby actions: one lobby and its players."""

    def __init__(self, status: LobbyStatus, count: int) -> None:
        self.lobby = Lobby(id=uuid.uuid4(), code="ABCDEF", status=status, solo=False)
        self.players = _players(count)
        for player in self.players:
            player.lobby_id = self.lobby.id
            player.is_host = False
        self.players[0].is_host = True

    async def get(self, model: type, key: uuid.UUID, **options: object) -> object:
        if model is Lobby:
            return self.lobby if self.lobby is not None and key == self.lobby.id else None
        return next((player for player in self.players if player.id == key), None)

    async def delete(self, row: Player | Lobby) -> None:
        if isinstance(row, Lobby):
            self.lobby = None
        else:
            self.players.remove(row)

    def host(self) -> Player:
        [host] = [player for player in self.players if player.is_host]
        return host


@pytest.fixture(autouse=True)
def fake_players(monkeypatch: pytest.MonkeyPatch) -> None:
    """lobby_players reads the fake database (in join order) instead of running a query."""

    async def lobby_players(db: FakeDb, lobby_id: uuid.UUID) -> list[Player]:
        return list(db.players)

    monkeypatch.setattr(lobby, "lobby_players", lobby_players)


def test_the_host_role_passes_to_the_next_player_in_join_order() -> None:
    host, second, third = _players(3)
    host.is_host, second.is_host, third.is_host = True, False, False
    assert lobby.pass_host([host, second, third], host) is second
    assert (host.is_host, second.is_host, third.is_host) == (False, True, False)


def test_only_the_host_leaving_passes_the_role() -> None:
    host, other = _players(2)
    host.is_host, other.is_host = True, False
    assert lobby.pass_host([host, other], other) is None
    assert host.is_host and not other.is_host


def test_the_last_player_has_nobody_to_pass_the_role_to() -> None:
    [host] = _players(1)
    host.is_host = True
    assert lobby.pass_host([host], host) is None


@pytest.mark.anyio
async def test_a_player_who_leaves_is_removed_from_the_lobby() -> None:
    db = FakeDb(LobbyStatus.WAITING, 4)
    leaving = db.players[2]
    await lobby.leave_lobby(db, leaving, LeaveLobby())
    assert leaving not in db.players
    assert len(db.players) == 3
    assert db.host() is db.players[0]


@pytest.mark.anyio
async def test_join_and_leave_frees_the_seat_for_the_start() -> None:
    """The bug: a player who left stayed in the lobby, so a 4-player case could not start."""
    case = _case()
    db = FakeDb(LobbyStatus.WAITING, case.player_count + 1)
    with pytest.raises(lobby.LobbyError, match="needs"):
        lobby.assign_slots(case, db.players, solo=False)
    await lobby.leave_lobby(db, db.players[-1], LeaveLobby())
    assert len(lobby.assign_slots(case, db.players, solo=False)) == case.player_count


@pytest.mark.anyio
async def test_when_the_host_leaves_the_next_player_becomes_host() -> None:
    db = FakeDb(LobbyStatus.WAITING, 3)
    host, second, _ = db.players
    await lobby.leave_lobby(db, host, LeaveLobby())
    assert host not in db.players
    assert db.host() is second


@pytest.mark.anyio
async def test_when_the_last_player_leaves_the_lobby_is_deleted() -> None:
    db = FakeDb(LobbyStatus.WAITING, 1)
    await lobby.leave_lobby(db, db.players[0], LeaveLobby())
    assert db.players == []
    assert db.lobby is None


@pytest.mark.anyio
async def test_the_lobby_stays_while_someone_is_left() -> None:
    db = FakeDb(LobbyStatus.WAITING, 2)
    await lobby.leave_lobby(db, db.players[0], LeaveLobby())
    assert db.lobby is not None


@pytest.mark.anyio
async def test_a_player_removed_meanwhile_cannot_act() -> None:
    """A kick that ended first removed the player: their leave or kick is refused, not crashed."""
    db = FakeDb(LobbyStatus.WAITING, 3)
    host, gone, other = db.players
    await db.delete(gone)
    with pytest.raises(lobby.LobbyError, match="no longer in this lobby"):
        await lobby.leave_lobby(db, gone, LeaveLobby())
    await db.delete(host)
    with pytest.raises(lobby.LobbyError, match="no longer in this lobby"):
        await lobby.kick_player(db, host, KickPlayer(player=str(other.id)))


@pytest.mark.anyio
async def test_nobody_can_leave_once_the_game_has_started() -> None:
    db = FakeDb(LobbyStatus.PLAYING, 4)
    with pytest.raises(lobby.LobbyError, match="already started"):
        await lobby.leave_lobby(db, db.players[1], LeaveLobby())
    assert len(db.players) == 4


@pytest.mark.anyio
async def test_the_host_can_kick_a_player() -> None:
    db = FakeDb(LobbyStatus.WAITING, 4)
    target = db.players[2]
    kicked = await lobby.kick_player(db, db.host(), KickPlayer(player=str(target.id)))
    assert kicked is target
    assert target not in db.players
    assert len(db.players) == 3


@pytest.mark.anyio
async def test_only_the_host_can_kick() -> None:
    db = FakeDb(LobbyStatus.WAITING, 4)
    _, player, target, _ = db.players
    with pytest.raises(lobby.LobbyError, match="Only the host"):
        await lobby.kick_player(db, player, KickPlayer(player=str(target.id)))
    assert len(db.players) == 4


@pytest.mark.anyio
async def test_the_host_cannot_kick_themselves_or_a_stranger() -> None:
    db = FakeDb(LobbyStatus.WAITING, 4)
    host = db.host()
    with pytest.raises(lobby.LobbyError, match="cannot kick yourself"):
        await lobby.kick_player(db, host, KickPlayer(player=str(host.id)))
    with pytest.raises(lobby.LobbyError, match="not in the lobby"):
        await lobby.kick_player(db, host, KickPlayer(player=str(uuid.uuid4())))
    assert len(db.players) == 4


@pytest.mark.anyio
async def test_nobody_can_be_kicked_once_the_game_has_started() -> None:
    db = FakeDb(LobbyStatus.PLAYING, 4)
    target = db.players[1]
    with pytest.raises(lobby.LobbyError, match="already started"):
        await lobby.kick_player(db, db.host(), KickPlayer(player=str(target.id)))
    assert len(db.players) == 4


# --- socket handlers for leave and kick ---------------------------------------------------


class FakeSocketDb(FakeDb):
    """FakeDb as the socket server's session: a context manager that commits."""

    connecting: Player | None = None

    async def __aenter__(self) -> "FakeSocketDb":
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None

    async def scalar(self, statement: object) -> Player | None:
        """The handshake looks the player up by token: the test sets who connects next."""
        return self.connecting


class SocketHarness:
    """A socket server whose connections, rooms and database are faked."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, db: FakeSocketDb) -> None:
        self.db = db
        self.sessions: dict[str, dict] = {}
        self.emitted: list[tuple[str, str | None]] = []
        self.disconnected: list[str] = []
        self.sio = create_socket_server(cors_origins=[], get_engine=lambda: None)
        monkeypatch.setattr("backend.sockets.AsyncSession", lambda *args, **kwargs: db)

        async def load_lobby_state(db: FakeDb, game_lobby: Lobby, connected: object) -> object:
            return LobbyState(
                code=game_lobby.code, status=game_lobby.status, solo=False, players=[]
            )

        monkeypatch.setattr(lobby, "load_lobby_state", load_lobby_state)

        async def get_session(sid: str, namespace: str | None = None) -> dict:
            return self.sessions.setdefault(sid, {})

        async def save_session(sid: str, session: dict, namespace: str | None = None) -> None:
            self.sessions[sid] = dict(session)

        async def emit(event: str, data: object = None, room: str | None = None, **kwargs: object):
            self.emitted.append((event, room or kwargs.get("to")))

        async def disconnect(sid: str, namespace: str | None = None) -> None:
            self.disconnected.append(sid)

        async def room(sid: str, room: str, namespace: str | None = None) -> None:
            return None

        for name, fake in [
            ("get_session", get_session),
            ("save_session", save_session),
            ("emit", emit),
            ("disconnect", disconnect),
            ("enter_room", room),
            ("leave_room", room),
        ]:
            monkeypatch.setattr(self.sio, name, fake)

    async def connect(self, sid: str, player: Player) -> None:
        self.db.connecting = player
        auth = {"lobby_code": self.db.lobby.code, "player_token": "token"}
        assert await self.sio.handlers["/"]["connect"](sid, {}, auth)

    async def call(self, event: str, sid: str, data: object) -> dict:
        return await self.sio.handlers["/"][event](sid, data)


@pytest.fixture
def lobby_sockets(monkeypatch: pytest.MonkeyPatch) -> SocketHarness:
    db = FakeSocketDb(LobbyStatus.WAITING, 3)
    lobby_sockets = SocketHarness(monkeypatch, db)
    return lobby_sockets


@pytest.mark.anyio
async def test_kick_tells_the_player_and_disconnects_all_their_tabs(
    lobby_sockets: SocketHarness,
) -> None:
    host, target, _ = lobby_sockets.db.players
    await lobby_sockets.connect("host-tab", host)
    await lobby_sockets.connect("target-tab-1", target)
    await lobby_sockets.connect("target-tab-2", target)

    ack = await lobby_sockets.call("lobby:kick", "host-tab", {"player": str(target.id)})

    assert ack["ok"] is True
    assert ("lobby:kicked", f"player:{target.id}") in lobby_sockets.emitted
    assert sorted(lobby_sockets.disconnected) == ["target-tab-1", "target-tab-2"]
    assert lobby_sockets.sessions["target-tab-1"] == {}
    assert target not in lobby_sockets.db.players
    assert lobby_sockets.emitted[-1] == ("lobby:state", str(lobby_sockets.db.lobby.id))


@pytest.mark.anyio
async def test_a_refused_kick_tells_and_disconnects_nobody(lobby_sockets: SocketHarness) -> None:
    host, player, target = lobby_sockets.db.players
    await lobby_sockets.connect("player-tab", player)
    await lobby_sockets.connect("target-tab", target)

    ack = await lobby_sockets.call("lobby:kick", "player-tab", {"player": str(target.id)})

    assert ack["ok"] is False
    assert all(event != "lobby:kicked" for event, _ in lobby_sockets.emitted)
    assert lobby_sockets.disconnected == []


@pytest.mark.anyio
async def test_leave_disconnects_the_players_other_tabs(lobby_sockets: SocketHarness) -> None:
    host, leaving, _ = lobby_sockets.db.players
    await lobby_sockets.connect("host-tab", host)
    await lobby_sockets.connect("leaving-tab-1", leaving)
    await lobby_sockets.connect("leaving-tab-2", leaving)

    ack = await lobby_sockets.call("lobby:leave", "leaving-tab-1", {})

    assert ack["ok"] is True
    assert lobby_sockets.disconnected == ["leaving-tab-2"]  # the first tab gets the ack
    assert lobby_sockets.sessions["leaving-tab-1"] == {}
    assert lobby_sockets.sessions["leaving-tab-2"] == {}
    assert leaving not in lobby_sockets.db.players
    ack = await lobby_sockets.call("lobby:leave", "leaving-tab-1", {})
    assert ack["ok"] is False  # the old tab no longer acts for the player


@pytest.mark.anyio
async def test_the_last_player_leaving_closes_the_lobby(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeSocketDb(LobbyStatus.WAITING, 1)
    lobby_sockets = SocketHarness(monkeypatch, db)
    [last] = db.players
    await lobby_sockets.connect("last-tab", last)

    ack = await lobby_sockets.call("lobby:leave", "last-tab", {})

    assert ack["ok"] is True
    assert db.lobby is None
