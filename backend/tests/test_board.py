"""Board checks that need no database (CI has no Postgres)."""

import uuid

import pytest
from sqlalchemy.exc import IntegrityError

from backend import board
from backend.models import (
    ONE_PIN_PER_REF,
    BoardItem,
    BoardLink,
    CaseRecord,
    FoundClue,
    InterrogationEntry,
    Lobby,
    Player,
)
from backend.sockets import create_socket_server
from shared_schemas import STATION
from shared_schemas.game_api import BoardConnect, BoardItemKind, BoardPin, LobbyStatus

BOARD_EVENTS = {
    "board:pin",
    "board:add_note",
    "board:edit_note",
    "board:move",
    "board:connect",
    "board:remove",
}


def test_board_events_are_registered() -> None:
    sio = create_socket_server(cors_origins=[])
    assert set(sio.handlers["/"]) >= BOARD_EVENTS


def test_an_id_that_is_not_a_uuid_is_rejected() -> None:
    with pytest.raises(board.BoardError):
        board._parse_id("not-a-uuid")


LOBBY_ID = uuid.uuid4()
OTHER_LOBBY_ID = uuid.uuid4()
QUOTE_ID = str(uuid.uuid4())


def _integrity_error(constraint: str) -> IntegrityError:
    """An IntegrityError shaped like SQLAlchemy's asyncpg one: the driver error is the cause."""
    violation = Exception("integrity violation")
    violation.constraint_name = constraint
    orig = Exception("integrity violation")
    orig.__cause__ = violation
    return IntegrityError("INSERT INTO board_items", {}, orig)


class FakeBoardDb:
    """Just enough of an AsyncSession for `board.pin` and `board.connect`.

    The board is a set of (lobby_id, kind, ref) pins plus board items by id and links as
    (source_id, target_id).
    """

    def __init__(
        self,
        *,
        status: LobbyStatus = LobbyStatus.PLAYING,
        in_notebook: bool = True,
        quotes: dict[str, uuid.UUID] | None = None,
        pinned: set[tuple[uuid.UUID, str, str]] = frozenset(),
        items: list[BoardItem] = (),
        links: set[tuple[uuid.UUID, uuid.UUID]] = frozenset(),
        flush_error: IntegrityError | None = None,
    ) -> None:
        self.status = status
        self.in_notebook = in_notebook
        self.quotes = {QUOTE_ID: LOBBY_ID} if quotes is None else quotes
        self.pinned = set(pinned)
        self.items = {item.id: item for item in items}
        self.links = set(links)
        self.flush_error = flush_error  # e.g. a teammate pins the same item first
        self.added: list[BoardItem | BoardLink] = []

    async def get(self, model: type, key: object) -> object | None:
        if model is Lobby:
            return Lobby(id=LOBBY_ID, status=self.status, case_id="case")
        if model is CaseRecord:
            return CaseRecord(id="case", data={"suspects": [{"id": "butler"}]})
        if model is FoundClue:
            return FoundClue(lobby_id=LOBBY_ID, clue_id=key[2]) if self.in_notebook else None
        if model is InterrogationEntry:
            lobby_id = self.quotes.get(str(key))
            return InterrogationEntry(id=key, lobby_id=lobby_id) if lobby_id else None
        if model is BoardItem:
            return self.items.get(key)
        raise AssertionError(f"unexpected get({model.__name__})")

    async def scalar(self, statement: object) -> uuid.UUID | None:
        params = statement.compile().params
        if "kind_1" in params:  # pin: is this item already on the board?
            key = (params["lobby_id_1"], str(params["kind_1"]), params["ref_1"])
            found = key in self.pinned
        else:  # connect: are these items already linked, either way round?
            assert params["lobby_id_1"] == LOBBY_ID
            found = (params["source_id_1"], params["target_id_1"]) in self.links or (
                params["source_id_2"],
                params["target_id_2"],
            ) in self.links
        return uuid.uuid4() if found else None

    def add(self, item: BoardItem | BoardLink) -> None:
        self.added.append(item)

    async def flush(self) -> None:
        if self.flush_error is not None:
            raise self.flush_error


def _player(location: str = STATION) -> Player:
    return Player(id=uuid.uuid4(), lobby_id=LOBBY_ID, location=location)


# --- pinning: a clue, suspect or quote goes on the board once -------------------------


def _pin(kind: str, ref: str) -> BoardPin:
    return BoardPin(kind=kind, ref=ref, x=0, y=0)


PINS = [("clue", "poison_vial"), ("suspect", "butler"), ("quote", QUOTE_ID)]


@pytest.mark.anyio
@pytest.mark.parametrize(("kind", "ref"), PINS)
async def test_an_item_not_on_the_board_is_pinned(kind: str, ref: str) -> None:
    db = FakeBoardDb()
    await board.pin(db, _player(), _pin(kind, ref))
    assert [(item.kind, item.ref) for item in db.added] == [(kind, ref)]


@pytest.mark.anyio
@pytest.mark.parametrize(("kind", "ref"), PINS)
async def test_an_item_already_on_the_board_is_refused(kind: str, ref: str) -> None:
    # Another player found and pinned it first; notebooks are personal, the board is not.
    db = FakeBoardDb(pinned={(LOBBY_ID, kind, ref)})
    with pytest.raises(board.BoardError, match="Already on the board."):
        await board.pin(db, _player(), _pin(kind, ref))
    assert db.added == []


@pytest.mark.anyio
async def test_the_same_ref_of_another_kind_is_not_a_duplicate() -> None:
    db = FakeBoardDb(pinned={(LOBBY_ID, "clue", "butler")})
    await board.pin(db, _player(), _pin("suspect", "butler"))
    assert len(db.added) == 1


@pytest.mark.anyio
async def test_a_pin_in_another_lobby_is_not_a_duplicate() -> None:
    db = FakeBoardDb(pinned={(OTHER_LOBBY_ID, "suspect", "butler")})
    await board.pin(db, _player(), _pin("suspect", "butler"))
    assert len(db.added) == 1


@pytest.mark.anyio
async def test_a_pin_racing_a_teammate_is_refused() -> None:
    db = FakeBoardDb(flush_error=_integrity_error(ONE_PIN_PER_REF))
    with pytest.raises(board.BoardError, match="Already on the board."):
        await board.pin(db, _player(), _pin("clue", "poison_vial"))


@pytest.mark.anyio
async def test_another_integrity_error_is_not_reported_as_a_duplicate() -> None:
    # E.g. the player left the lobby between the checks and the insert.
    error = _integrity_error("board_items_added_by_fkey")
    db = FakeBoardDb(flush_error=error)
    with pytest.raises(IntegrityError) as raised:
        await board.pin(db, _player(), _pin("clue", "poison_vial"))
    assert raised.value is error


PIN_REFUSALS = [
    ({"status": LobbyStatus.WAITING}, STATION, "clue", "poison_vial", "not in progress"),
    ({"status": LobbyStatus.FINISHED}, STATION, "clue", "poison_vial", "not in progress"),
    ({}, "library", "clue", "poison_vial", "at the police station"),
    ({"in_notebook": False}, STATION, "clue", "poison_vial", "from your notebook"),
    ({}, STATION, "suspect", "gardener", "Unknown suspect"),
    ({"quotes": {}}, STATION, "quote", QUOTE_ID, "Unknown quote"),
    ({"quotes": {QUOTE_ID: OTHER_LOBBY_ID}}, STATION, "quote", QUOTE_ID, "Unknown quote"),
]


@pytest.mark.anyio
@pytest.mark.parametrize(("db_state", "location", "kind", "ref", "message"), PIN_REFUSALS)
async def test_a_pin_breaking_a_rule_is_refused(
    db_state: dict, location: str, kind: str, ref: str, message: str
) -> None:
    db = FakeBoardDb(**db_state)
    with pytest.raises(board.BoardError, match=message):
        await board.pin(db, _player(location), _pin(kind, ref))
    assert db.added == []


# --- connecting: a string between two items of the same board -------------------------


def _item(lobby_id: uuid.UUID = LOBBY_ID) -> BoardItem:
    return BoardItem(id=uuid.uuid4(), lobby_id=lobby_id, kind=BoardItemKind.NOTE, text="?")


def _connect(source: BoardItem | uuid.UUID, target: BoardItem | uuid.UUID) -> BoardConnect:
    ids = [getattr(end, "id", end) for end in (source, target)]
    return BoardConnect(source=str(ids[0]), target=str(ids[1]))


@pytest.mark.anyio
async def test_two_items_are_connected() -> None:
    a, b = _item(), _item()
    db = FakeBoardDb(items=[a, b])
    await board.connect(db, _player(), _connect(a, b))
    assert [(link.source_id, link.target_id) for link in db.added] == [(a.id, b.id)]


@pytest.mark.anyio
@pytest.mark.parametrize("reverse", [False, True], ids=["same-way", "reverse"])
async def test_items_already_linked_either_way_are_refused(reverse: bool) -> None:
    a, b = _item(), _item()
    db = FakeBoardDb(items=[a, b], links={(b.id, a.id) if reverse else (a.id, b.id)})
    with pytest.raises(board.BoardError, match="already linked"):
        await board.connect(db, _player(), _connect(a, b))
    assert db.added == []


@pytest.mark.anyio
async def test_an_item_cannot_be_linked_to_itself() -> None:
    a = _item()
    db = FakeBoardDb(items=[a])
    with pytest.raises(board.BoardError, match="linked to itself"):
        await board.connect(db, _player(), _connect(a, a))
    assert db.added == []


@pytest.mark.anyio
@pytest.mark.parametrize("on_board", [False, True], ids=["unknown", "other-lobby"])
async def test_an_item_not_on_this_board_cannot_be_linked(on_board: bool) -> None:
    a, stranger = _item(), _item(OTHER_LOBBY_ID)
    db = FakeBoardDb(items=[a, stranger] if on_board else [a])
    with pytest.raises(board.BoardError, match="not on the board"):
        await board.connect(db, _player(), _connect(a, stranger))
    assert db.added == []


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("db_state", "location", "message"),
    [
        ({"status": LobbyStatus.FINISHED}, STATION, "not in progress"),
        ({}, "library", "at the police station"),
    ],
)
async def test_a_link_outside_the_station_or_game_is_refused(
    db_state: dict, location: str, message: str
) -> None:
    a, b = _item(), _item()
    db = FakeBoardDb(items=[a, b], **db_state)
    with pytest.raises(board.BoardError, match=message):
        await board.connect(db, _player(location), _connect(a, b))
    assert db.added == []
