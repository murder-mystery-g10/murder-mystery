"""Backend <-> frontend contract: REST bodies and Socket.IO event payloads.

Socket.IO rules:
- Event names are `domain:action`.
- Client -> server events are intents; the server checks them and answers with an ack.
- Server -> client events carry state; each player only receives what they may see.
- The client connects with `SocketAuth` as the `auth` option of the handshake.
"""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from shared_schemas.ai_api import MAX_QUESTION_LENGTH, Emotion
from shared_schemas.base import Id, Schema
from shared_schemas.case import AccusationOption, Briefing, ClueIcon, Difficulty
from shared_schemas.health import HealthResponse, ReadinessResponse

PlayerName = Annotated[str, Field(min_length=1, max_length=24)]


# --- REST ---------------------------------------------------------------------------


class CreateLobbyRequest(Schema):
    player_name: PlayerName
    solo: bool = Field(default=False, description="Solo test mode: one player sees every room")


class JoinLobbyRequest(Schema):
    player_name: PlayerName


class LobbySession(Schema):
    lobby_code: str
    player_id: Id
    player_token: str = Field(description="Secret; sent as auth in the Socket.IO handshake")


class CaseSummary(Schema):
    case_id: Id
    title: str
    difficulty: Difficulty
    player_count: int
    min_players: int = Field(default=3, description="Fewest players the case can start with")
    max_players: int = Field(default=6, description="Most players the case can start with")
    summary: str


# --- Socket.IO: handshake, acks ---------------------------------------------------------


class SocketAuth(Schema):
    lobby_code: str
    player_token: str


class ConnectRefusedReason(StrEnum):
    INVALID = "invalid"
    REMOVED = "removed"


class ConnectRefused(Schema):
    """Data of the `connect_error` the client gets when the handshake is refused."""

    reason: ConnectRefusedReason = Field(
        description="invalid: unknown lobby code or token; removed: a vote removed the player"
    )
    message: str = Field(description="Shown to the player")


class Ack(Schema):
    ok: bool
    error: str | None = Field(default=None, description="Shown to the player when ok is false")


class Ping(Schema):
    """Empty payload."""


class Pong(Schema):
    message: Literal["pong"]


# --- lobby --------------------------------------------------------------------------


class LobbyStatus(StrEnum):
    WAITING = "waiting"
    PLAYING = "playing"
    FINISHED = "finished"


class Player(Schema):
    id: Id
    name: str
    is_host: bool = Field(description="Passes to the next online player when the host leaves")
    connected: bool
    offline_since: datetime | None = Field(
        default=None, description="When the player went offline; null while connected"
    )
    removed: bool = Field(
        default=False, description="Removed by a vote; can no longer rejoin the game"
    )
    location: Id | None = Field(default=None, description="Room id, 'station', or null")


class LobbyState(Schema):
    code: str
    status: LobbyStatus
    solo: bool
    players: list[Player]
    case: CaseSummary | None = None
    pause_ends_at: datetime | None = Field(
        default=None,
        description="Set only while the game is paused: when it ends as unsolved",
    )


class SelectCase(Schema):
    case_id: Id


class StartGame(Schema):
    """Empty payload. Host only; needs 3 to 6 players, or solo mode."""


class PresenceUpdate(Schema):
    players: list[Player]


class GamePaused(Schema):
    """Fewer than 3 players online: no exploring, no questions, no votes until resumed."""

    ends_at: datetime = Field(
        description="When the game ends as unsolved; the scoring timer is stopped until then"
    )


class GameResumed(Schema):
    """Empty payload. 3 players are online again; the scoring timer runs again."""


# --- removal vote -------------------------------------------------------------------


class RemovalStatus(StrEnum):
    PENDING = "pending"
    PASSED = "passed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ProposeRemoval(Schema):
    """Start a vote to remove a player who has been offline for at least 60 s."""

    player: Id


class RemovalVote(Schema):
    id: Id
    target: Id
    proposed_by: Id
    status: RemovalStatus = Field(
        description="cancelled: the target reconnected before the vote passed"
    )
    votes: dict[Id, bool] = Field(description="Player id -> accepted; only online players vote")
    needed: int = Field(
        description="Yes votes needed: a majority of the online players, the target excluded"
    )


class VoteRemoval(Schema):
    vote: Id
    accept: bool


class RemovalState(Schema):
    vote: RemovalVote | None = Field(
        description="The open vote, or the one that just ended (see status); null: no vote"
    )


# --- exploration --------------------------------------------------------------------


class RoomAccess(Schema):
    room: Id
    yours: bool = Field(description="False: the door says another team handles this room")
    unlocked: bool
    lock: Literal["key", "code"] | None = None


class ClueCard(Schema):
    id: Id
    title: str
    icon: ClueIcon
    text: str
    room: Id
    found_by: Id


class EnterRoom(Schema):
    room: Id = Field(description="Room id, or 'station'")


class InspectObject(Schema):
    object: Id


class InspectAck(Ack):
    clues: list[ClueCard] = Field(default_factory=list, description="Clues found on the object")
    text: str | None = Field(
        default=None,
        description="Object without clues: what the player reads; None: 'Nothing of interest.'",
    )


class UnlockRoom(Schema):
    room: Id
    key_clue: Id | None = Field(default=None, description="Key lock: a key from your notebook")
    code: str | None = Field(default=None, description="Code lock: the code")


class RoomUnlocked(Schema):
    room: Id
    by: Id


# --- board --------------------------------------------------------------------------


class BoardItemKind(StrEnum):
    CLUE = "clue"
    SUSPECT = "suspect"
    NOTE = "note"
    QUOTE = "quote"


class BoardItem(Schema):
    id: Id
    kind: BoardItemKind
    ref: Id | None = Field(default=None, description="Clue, suspect or interrogation entry id")
    text: str | None = Field(default=None, description="Note text")
    x: float
    y: float
    added_by: Id
    # The clue card of a pinned clue, so teammates who did not find it can read it.
    clue: ClueCard | None = None


class BoardLink(Schema):
    id: Id
    source: Id
    target: Id


class BoardState(Schema):
    items: list[BoardItem]
    links: list[BoardLink]


class BoardPin(Schema):
    kind: Literal["clue", "suspect", "quote"]
    ref: Id
    x: float
    y: float


class BoardAddNote(Schema):
    text: str = Field(min_length=1, max_length=500)
    x: float
    y: float


class BoardEditNote(Schema):
    item: Id
    text: str = Field(min_length=1, max_length=500)


class BoardMove(Schema):
    item: Id
    x: float
    y: float


class BoardConnect(Schema):
    source: Id
    target: Id


class BoardRemove(Schema):
    id: Id = Field(description="Item or link id")


# --- interrogation ------------------------------------------------------------------


class SuspectCard(Schema):
    id: Id
    name: str
    role: str
    archetype: Id
    portrait: str | None = Field(
        default=None,
        description=(
            "Portrait path in the theme folder with an {emotion} placeholder; "
            "null: the theme's portrait for the archetype"
        ),
    )
    initial_statement: str


class Ask(Schema):
    suspect: Id
    question: str = Field(min_length=1, max_length=MAX_QUESTION_LENGTH)
    evidence: Id | None = Field(default=None, description="Clue or quote id from the board")


class SuspectRef(Schema):
    suspect: Id


class InterrogationEntry(Schema):
    id: Id
    suspect: Id
    asked_by: Id
    question: str
    evidence: Id | None = None
    answer: str
    emotion: Emotion
    intensity: float = Field(ge=0, le=1)


class InterrogationAnswer(Schema):
    entry: InterrogationEntry
    questions_left: int


class SuspectUnavailable(Schema):
    suspect: Id
    message: str = Field(description="E.g. 'The suspect refuses to speak for now'")


class SuspectInterrogation(Schema):
    suspect: Id
    questions_left: int
    entries: list[InterrogationEntry]


# --- accusation, end ----------------------------------------------------------------


class AccusationChoices(Schema):
    culprit: Id
    motive: Id
    method: Id


class AccusationOptions(Schema):
    """The culprit is chosen among the suspects."""

    motive_options: list[AccusationOption]
    method_options: list[AccusationOption]


class AccusationProposal(Schema):
    id: Id
    proposed_by: Id
    choices: AccusationChoices
    votes: dict[Id, bool] = Field(description="Player id -> accepted; all must accept")


class AccusationState(Schema):
    proposal: AccusationProposal | None = Field(description="None after a rejection")


class VoteAccusation(Schema):
    proposal: Id
    accept: bool


class ScoreBreakdown(Schema):
    culprit: int
    motive: int
    method: int
    time_bonus: int
    unused_questions: int
    total: int
    elapsed_seconds: int = Field(description="Time played; paused time does not count")


class MissedClue(Schema):
    id: Id
    title: str
    icon: ClueIcon
    text: str
    room: Id


class GameResult(Schema):
    chosen: AccusationChoices
    correct: AccusationChoices
    score: ScoreBreakdown
    reveal: str
    missed_clues: list[MissedClue]


class UnsolvedResult(Schema):
    """The pause countdown ended: the game ends as unsolved and shows the reveal."""

    correct: AccusationChoices
    reveal: str
    missed_clues: list[MissedClue]
    elapsed_seconds: int = Field(description="Time played; paused time does not count")


# --- snapshot -----------------------------------------------------------------------


class GameSnapshot(Schema):
    """Everything one player may see. Sent at the start and on every (re)connect."""

    lobby: LobbyState
    you: Id
    theme: Id
    started_at: datetime
    briefing: Briefing
    rooms: list[RoomAccess]
    notebook: list[ClueCard]
    board: BoardState
    suspects: list[SuspectCard]
    interrogations: list[SuspectInterrogation]
    accusation_options: AccusationOptions
    accusation: AccusationProposal | None = None
    removal: RemovalVote | None = Field(default=None, description="The open removal vote")
    # Set once the game has ended, so a player who reconnects still gets the end screen.
    result: GameResult | None = None
    unsolved: UnsolvedResult | None = Field(
        default=None, description="Set when the game ended unsolved after a pause"
    )


# --- event registry -----------------------------------------------------------------


@dataclass(frozen=True)
class ClientEvent:
    payload: type[BaseModel]
    description: str
    ack: type[BaseModel] = Ack


@dataclass(frozen=True)
class ServerEvent:
    payload: type[BaseModel]
    description: str


CLIENT_EVENTS: dict[str, ClientEvent] = {
    "system:ping": ClientEvent(Ping, "Connectivity check", ack=Pong),
    "lobby:select_case": ClientEvent(SelectCase, "Host picks the case"),
    "lobby:start": ClientEvent(StartGame, "Host starts the game"),
    "room:enter": ClientEvent(EnterRoom, "Move to one of your rooms, or to the station"),
    "room:unlock": ClientEvent(UnlockRoom, "Use a key from your notebook or enter a code"),
    "object:inspect": ClientEvent(
        InspectObject, "Click an object; found clues go to your notebook", ack=InspectAck
    ),
    "board:pin": ClientEvent(BoardPin, "Pin a clue, suspect or quote (station only)"),
    "board:add_note": ClientEvent(BoardAddNote, "Add a free note"),
    "board:edit_note": ClientEvent(BoardEditNote, "Edit a note"),
    "board:move": ClientEvent(BoardMove, "Move an item"),
    "board:connect": ClientEvent(BoardConnect, "Link two items with a string"),
    "board:remove": ClientEvent(BoardRemove, "Remove an item or a link"),
    "interrogation:ask": ClientEvent(
        Ask, "Ask a suspect (station only); uses one of the team's questions"
    ),
    "accusation:propose": ClientEvent(
        AccusationChoices, "Propose the final accusation; not while a removal vote is open"
    ),
    "accusation:vote": ClientEvent(VoteAccusation, "Accept or reject the proposal"),
    "removal:propose": ClientEvent(
        ProposeRemoval,
        "Start a vote to remove a player offline for 60 s; not while an accusation vote is open",
    ),
    "removal:vote": ClientEvent(VoteRemoval, "Accept or reject the removal"),
}

SERVER_EVENTS: dict[str, ServerEvent] = {
    "lobby:state": ServerEvent(LobbyState, "Lobby changed; sent to everyone in it"),
    "game:snapshot": ServerEvent(GameSnapshot, "Full personal state, at start and on reconnect"),
    "presence:update": ServerEvent(PresenceUpdate, "Who is where (top bar)"),
    "room:unlocked": ServerEvent(RoomUnlocked, "A door opened for everyone with access"),
    "board:state": ServerEvent(BoardState, "The whole board, after every change"),
    "interrogation:thinking": ServerEvent(SuspectRef, "A suspect is answering; wait for them"),
    "interrogation:answer": ServerEvent(InterrogationAnswer, "A suspect answered"),
    "interrogation:unavailable": ServerEvent(
        SuspectUnavailable, "The AI did not answer; the question was not used"
    ),
    "accusation:state": ServerEvent(AccusationState, "Accusation proposed, voted or rejected"),
    "game:ended": ServerEvent(GameResult, "Score, correct answers, reveal and missed clues"),
    "game:paused": ServerEvent(GamePaused, "Fewer than 3 players online; the countdown starts"),
    "game:resumed": ServerEvent(GameResumed, "3 players online again; the game goes on"),
    "game:unsolved": ServerEvent(
        UnsolvedResult, "The pause countdown ended: correct answers, reveal and missed clues"
    ),
    "removal:state": ServerEvent(
        RemovalState,
        "Removal vote opened, voted, passed, failed or cancelled; a pass also sends new snapshots",
    ),
}


def _collect_models() -> list[type[BaseModel]]:
    models: list[type[BaseModel]] = [
        HealthResponse,
        ReadinessResponse,
        CreateLobbyRequest,
        JoinLobbyRequest,
        LobbySession,
        CaseSummary,
        SocketAuth,
        ConnectRefused,
    ]
    for client_event in CLIENT_EVENTS.values():
        models += [client_event.payload, client_event.ack]
    for server_event in SERVER_EVENTS.values():
        models.append(server_event.payload)
    return list(dict.fromkeys(models))


MODELS = _collect_models()


def socket_events_manifest() -> dict[str, dict[str, dict[str, str]]]:
    return {
        "client_to_server": {
            name: {
                "payload": event.payload.__name__,
                "ack": event.ack.__name__,
                "description": event.description,
            }
            for name, event in CLIENT_EVENTS.items()
        },
        "server_to_client": {
            name: {"payload": event.payload.__name__, "description": event.description}
            for name, event in SERVER_EVENTS.items()
        },
    }


def socket_events_markdown() -> str:
    lines = [
        "# Socket.IO events",
        "",
        "Generated from `shared_schemas.game_api`; do not edit by hand.",
        "Payload types are defined in `game-api.schema.json`.",
        "Game rules behind these events: `docs/game-rules.md`.",
        "",
        "## Handshake",
        "",
        "The client connects with `SocketAuth` as the `auth` option. A refused handshake gives",
        "a `connect_error` whose data is `ConnectRefused`.",
        "",
        "## Client → server",
        "",
        "Every event is answered with an ack.",
        "",
        "| Event | Payload | Ack | Description |",
        "|---|---|---|---|",
    ]
    lines += [
        f"| `{name}` | `{e.payload.__name__}` | `{e.ack.__name__}` | {e.description} |"
        for name, e in CLIENT_EVENTS.items()
    ]
    lines += ["", "## Server → client", "", "| Event | Payload | Description |", "|---|---|---|"]
    lines += [
        f"| `{name}` | `{e.payload.__name__}` | {e.description} |"
        for name, e in SERVER_EVENTS.items()
    ]
    return "\n".join(lines) + "\n"
