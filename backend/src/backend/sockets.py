import asyncio
import hashlib
import logging
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
import socketio
from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from backend import accusation, board, exploration, interrogation, lifecycle, lobby
from backend.ai_client import AIClient
from backend.models import Accusation, AccusationStatus, AccusationVote, Lobby, Player
from shared_schemas.game_api import (
    AccusationChoices,
    AccusationState,
    Ack,
    Ask,
    BoardAddNote,
    BoardConnect,
    BoardEditNote,
    BoardMove,
    BoardPin,
    BoardRemove,
    EnterRoom,
    InspectAck,
    InspectObject,
    InterrogationAnswer,
    LobbyStatus,
    RoomUnlocked,
    SelectCase,
    StartGame,
    SuspectRef,
    SuspectUnavailable,
    UnlockRoom,
    VoteAccusation,
)

logger = logging.getLogger(__name__)

# Rule errors whose message is sent back to the player in the ack.
GAME_ERRORS = (
    board.BoardError,
    exploration.ExplorationError,
    lobby.LobbyError,
    accusation.AccusationError,
    interrogation.InterrogationError,
)


class Refused(Exception):
    """The event is refused; the message goes into the ack."""


def lobby_room(lobby_id: uuid.UUID) -> str:
    """Socket.IO room with every connection of a lobby."""
    return str(lobby_id)


def player_room(player_id: uuid.UUID) -> str:
    """Socket.IO room with every connection (tab, device) of one player."""
    return f"player:{player_id}"


def create_socket_server(
    cors_origins: list[str],
    get_engine: Callable[[], AsyncEngine] | None = None,
    get_ai_client: Callable[[], AIClient] | None = None,
) -> socketio.AsyncServer:
    """Socket.IO server. Event names follow the `domain:action` convention.

    `get_engine` and `get_ai_client` return the database engine and the AI service client; they
    are callables because both are created in the app's lifespan, after this server is built.
    """
    sio = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins=cors_origins)

    # Who is online: player id -> their open connections (tabs, devices). Connection details
    # stay in memory; everything else is in the database (docs/database.md).
    online: dict[uuid.UUID, set[str]] = {}

    def _connected() -> set[uuid.UUID]:
        return {player_id for player_id, sids in online.items() if sids}

    def _db() -> AsyncSession:
        assert get_engine is not None, "create_socket_server needs get_engine for game events"
        return AsyncSession(get_engine(), expire_on_commit=False)

    def _error(message: str) -> dict:
        return Ack(ok=False, error=message).model_dump(mode="json")

    def _ok() -> dict:
        return Ack(ok=True).model_dump(mode="json")

    async def _apply(
        sid: str,
        data: object,
        schema: type[BaseModel],
        action: Callable[[AsyncSession, Player, Any], Awaitable[Any]],
    ) -> tuple[Player, Any]:
        """Validate the payload, run the action for this connection's player and commit.

        Returns the player and the action's result; raises `Refused` with the ack message.
        """
        try:
            payload = schema.model_validate(data or {})
        except ValidationError:
            raise Refused("Invalid data.") from None
        player_id = (await sio.get_session(sid)).get("player_id")
        if player_id is None:
            raise Refused("You are not in a game.")
        async with _db() as db:
            player = await db.get(Player, uuid.UUID(player_id))
            if player is None:
                raise Refused("You are not in a game.")
            try:
                result = await action(db, player, payload)
            except GAME_ERRORS as error:
                await db.rollback()
                raise Refused(str(error)) from None
            await db.commit()
        return player, result

    async def _send_lobby_state(db: AsyncSession, game_lobby: Lobby) -> None:
        state = await lobby.load_lobby_state(db, game_lobby, _connected())
        payload = state.model_dump(mode="json")
        payload["pause_ends_at"] = (
            game_lobby.pause_ends_at.isoformat() if game_lobby.pause_ends_at else None
        )
        players = await lobby.lobby_players(db, game_lobby.id)
        by_id = {str(player.id): player for player in players}
        for item in payload["players"]:
            player = by_id[item["id"]]
            item["offline_since"] = (
                player.offline_since.isoformat() if player.offline_since else None
            )
            item["rooms_shared"] = player.rooms_shared
        await sio.emit("lobby:state", payload, room=lobby_room(game_lobby.id))

    async def _send_presence(db: AsyncSession, lobby_id: uuid.UUID) -> None:
        presence = await lobby.load_presence(db, lobby_id, _connected())
        payload = presence.model_dump(mode="json")
        players = await lobby.lobby_players(db, lobby_id)
        by_id = {str(player.id): player for player in players}
        for item in payload["players"]:
            player = by_id[item["id"]]
            item["offline_since"] = (
                player.offline_since.isoformat() if player.offline_since else None
            )
            item["rooms_shared"] = player.rooms_shared
        await sio.emit("presence:update", payload, room=lobby_room(lobby_id))

    async def _send_snapshot(db: AsyncSession, player: Player, to: str) -> None:
        snapshot = await lobby.load_snapshot(db, player, _connected())
        payload = snapshot.model_dump(mode="json")
        game_lobby = await db.get(Lobby, player.lobby_id)
        payload["unsolved"] = game_lobby.unsolved_result if game_lobby else None
        await sio.emit("game:snapshot", payload, to=to)

    async def _broadcast_game_state(lobby_id: uuid.UUID, *, board_changed: bool = False) -> None:
        async with _db() as db:
            game_lobby = await db.get(Lobby, lobby_id)
            if game_lobby is None:
                return
            if game_lobby.status != LobbyStatus.WAITING:
                for each in await lobby.lobby_players(db, lobby_id):
                    await _send_snapshot(db, each, to=player_room(each.id))
            if board_changed and game_lobby.status == LobbyStatus.PLAYING:
                players = await lobby.lobby_players(db, lobby_id)
                if players:
                    game = await exploration.load_game(db, players[0], finished=True)
                    state = await board.load_board(db, lobby_id, game.case)
                    await sio.emit(
                        "board:state", state.model_dump(mode="json"), room=lobby_room(lobby_id)
                    )
            await _send_presence(db, lobby_id)

    async def _sync_lifecycle(lobby_id: uuid.UUID) -> str | None:
        async with _db() as db:
            game_lobby = await db.get(Lobby, lobby_id)
            if game_lobby is None:
                return None
            transition = await lifecycle.sync_presence(db, game_lobby, _connected())
            pause_ends_at = game_lobby.pause_ends_at
            await db.commit()
        if transition == "paused":
            await sio.emit(
                "game:paused",
                {"ends_at": pause_ends_at.isoformat() if pause_ends_at else None},
                room=lobby_room(lobby_id),
            )
        elif transition == "resumed":
            await sio.emit("game:resumed", {}, room=lobby_room(lobby_id))
        await _announce(lobby_id)
        if transition is not None:
            await _broadcast_game_state(lobby_id)
        return transition

    async def _lifecycle_worker() -> None:
        """Poll persisted deadlines; database timestamps survive backend restarts."""
        # Reconcile connections lost during a backend restart.
        while True:
            try:
                async with _db() as db:
                    active = await db.scalars(
                        select(Lobby).where(Lobby.status == LobbyStatus.PLAYING)
                    )
                    for game_lobby in active:
                        await lifecycle.sync_presence(db, game_lobby, set())
                    await db.commit()
                break
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Lifecycle startup reconciliation failed; retrying.")
                await asyncio.sleep(1)

        while True:
            await asyncio.sleep(1)
            try:
                async with _db() as db:
                    changed, unsolved = await lifecycle.process_deadlines(db, _connected())
                    await db.commit()

                for lobby_id in changed:
                    await _broadcast_game_state(lobby_id, board_changed=True)

                for lobby_id, result in unsolved:
                    await sio.emit(
                        "game:unsolved",
                        result,
                        room=lobby_room(lobby_id),
                    )
                    await _broadcast_game_state(lobby_id)

            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Lifecycle worker iteration failed; retrying.")

    async def _announce(
        lobby_id: uuid.UUID, sid: str | None = None, *, include_pause: bool = True
    ) -> None:
        """Tell the lobby who is online: lobby:state before the game, presence:update after start.

        With `sid` (a new connection once the game has started, even if it has ended), also send
        it the player's snapshot, which holds the result after the end.
        """
        async with _db() as db:
            game_lobby = await db.get(Lobby, lobby_id)
            if game_lobby is None:
                return
            if game_lobby.status == LobbyStatus.WAITING:
                await _send_lobby_state(db, game_lobby)
                return
            if sid is not None:
                player_id = (await sio.get_session(sid))["player_id"]
                player = await db.get(Player, uuid.UUID(player_id))
                if player is not None:
                    await _send_snapshot(db, player, to=sid)
                    if include_pause and game_lobby.paused_at is not None:
                        await sio.emit(
                            "game:paused",
                            {
                                "ends_at": (
                                    game_lobby.pause_ends_at.isoformat()
                                    if game_lobby.pause_ends_at
                                    else None
                                )
                            },
                            to=sid,
                        )
                    if game_lobby.unsolved_result is not None:
                        await sio.emit("game:unsolved", game_lobby.unsolved_result, to=sid)
            await _send_presence(db, lobby_id)

    # --- connection ---------------------------------------------------------------------

    @sio.event
    async def connect(sid: str, environ: dict, auth: dict | None = None) -> bool:
        """Without auth (e.g. the status page): connect, but only system:ping works.

        With `SocketAuth` (lobby code + player token): refuse a wrong token, otherwise join the
        lobby's room and the player's own room so they get their updates. Then the lobby learns
        the player is online, and once the game has started the player gets their game:snapshot.
        """
        auth = auth or {}
        token, code = auth.get("player_token"), auth.get("lobby_code")
        if not token and not code:
            logger.info("client connected without a game: %s", sid)
            return True
        if not token or not code or get_engine is None:
            return False
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        async with _db() as db:
            player = await db.scalar(
                select(Player)
                .join(Lobby, Lobby.id == Player.lobby_id)
                .where(Player.token_hash == token_hash, Lobby.code == code)
            )
            if player is None:
                return False
        await sio.save_session(sid, {"player_id": str(player.id), "lobby_id": str(player.lobby_id)})
        await sio.enter_room(sid, lobby_room(player.lobby_id))
        await sio.enter_room(sid, player_room(player.id))
        online.setdefault(player.id, set()).add(sid)
        logger.info("player %s connected: %s", player.id, sid)
        transition = await _sync_lifecycle(player.lobby_id)
        await _announce(player.lobby_id, sid, include_pause=transition != "paused")
        return True

    @sio.event
    async def disconnect(sid: str, reason: str | None = None) -> None:
        logger.info("client disconnected: %s (%s)", sid, reason)
        session = await sio.get_session(sid)
        if "player_id" not in session:
            return
        player_id = uuid.UUID(session["player_id"])
        sids = online.get(player_id, set())
        sids.discard(sid)
        if not sids:
            online.pop(player_id, None)
            lobby_id = uuid.UUID(session["lobby_id"])
            await _sync_lifecycle(lobby_id)
            await _recount_votes(lobby_id)

    @sio.on("system:ping")
    async def ping(sid: str, data: object = None) -> dict[str, str]:
        return {"message": "pong"}

    # --- lobby --------------------------------------------------------------------------

    @sio.on("lobby:select_case")
    async def lobby_select_case(sid: str, data: object = None) -> dict:
        try:
            player, _ = await _apply(sid, data, SelectCase, lobby.select_case)
        except Refused as refused:
            return _error(str(refused))
        async with _db() as db:
            game_lobby = await db.get(Lobby, player.lobby_id)
            if game_lobby is not None:
                await _send_lobby_state(db, game_lobby)
        return _ok()

    @sio.on("lobby:start")
    async def lobby_start(sid: str, data: object = None) -> dict:
        """Start the game, then send lobby:state to everyone and each player their snapshot."""
        try:
            player, _ = await _apply(sid, data, StartGame, lobby.start_game)
        except Refused as refused:
            return _error(str(refused))
        await _sync_lifecycle(player.lobby_id)
        async with _db() as db:
            game_lobby = await db.get(Lobby, player.lobby_id)
            if game_lobby is not None:
                await _send_lobby_state(db, game_lobby)
            for each in await lobby.lobby_players(db, player.lobby_id):
                await _send_snapshot(db, each, to=player_room(each.id))
        return _ok()

    # --- exploration --------------------------------------------------------------------

    @sio.on("room:enter")
    async def room_enter(sid: str, data: object = None) -> dict:
        try:
            player, _ = await _apply(sid, data, EnterRoom, exploration.enter_room)
        except Refused as refused:
            return _error(str(refused))
        async with _db() as db:
            await _send_presence(db, player.lobby_id)
        return _ok()

    @sio.on("object:inspect")
    async def object_inspect(sid: str, data: object = None) -> dict:
        try:
            _, (clues, text) = await _apply(sid, data, InspectObject, exploration.inspect_object)
        except Refused as refused:
            return InspectAck(ok=False, error=str(refused)).model_dump(mode="json")
        return InspectAck(ok=True, clues=clues, text=text).model_dump(mode="json")

    @sio.on("room:unlock")
    async def room_unlock(sid: str, data: object = None) -> dict:
        try:
            player, with_access = await _apply(sid, data, UnlockRoom, exploration.unlock_room)
        except Refused as refused:
            return _error(str(refused))
        event = RoomUnlocked(room=data["room"], by=str(player.id)).model_dump(mode="json")
        for player_id in with_access:
            await sio.emit("room:unlocked", event, room=player_room(player_id))
        return _ok()

    # --- board --------------------------------------------------------------------------

    def _board_event(
        event: str,
        schema: type[BaseModel],
        action: Callable[[AsyncSession, Player, Any], Awaitable[None]],
    ) -> None:
        """Register a board event: apply it, then send board:state to the whole lobby."""

        @sio.on(event)
        async def handler(sid: str, data: object = None) -> dict:
            try:
                player, _ = await _apply(sid, data, schema, action)
            except Refused as refused:
                return _error(str(refused))
            async with _db() as db:
                state = await board.load_board(db, player.lobby_id)
            await sio.emit(
                "board:state", state.model_dump(mode="json"), room=lobby_room(player.lobby_id)
            )
            return _ok()

    _board_event("board:pin", BoardPin, board.pin)
    _board_event("board:add_note", BoardAddNote, board.add_note)
    _board_event("board:edit_note", BoardEditNote, board.edit_note)
    _board_event("board:move", BoardMove, board.move)
    _board_event("board:connect", BoardConnect, board.connect)
    _board_event("board:remove", BoardRemove, board.remove)

    # --- accusation ---------------------------------------------------------------------

    async def _send_accusation_state(proposal: Accusation) -> None:
        """accusation:state to the lobby; no proposal once it was rejected."""
        async with _db() as db:
            votes = await db.scalars(
                select(AccusationVote).where(AccusationVote.accusation_id == proposal.id)
            )
            shown = (
                None
                if proposal.status == AccusationStatus.REJECTED
                else lobby.accusation_proposal(proposal, list(votes))
            )
        state = AccusationState(proposal=shown).model_dump(mode="json")
        await sio.emit("accusation:state", state, room=lobby_room(proposal.lobby_id))

    @sio.on("accusation:propose")
    async def accusation_propose(sid: str, data: object = None) -> dict:
        """Send the new accusation:state; the proposer's own vote may already end the game."""

        async def propose(
            db: AsyncSession, player: Player, payload: AccusationChoices
        ) -> accusation.VoteOutcome:
            return await accusation.propose(db, player, payload, _connected())

        try:
            _, outcome = await _apply(sid, data, AccusationChoices, propose)
        except Refused as refused:
            return _error(str(refused))
        await _send_vote_outcome(outcome)
        return _ok()

    async def _send_vote_outcome(outcome: accusation.VoteOutcome) -> None:
        """The new accusation:state; when the game ended, also game:ended."""
        await _send_accusation_state(outcome.accusation)
        if outcome.result is not None:
            await sio.emit(
                "game:ended",
                outcome.result.model_dump(mode="json"),
                room=lobby_room(outcome.accusation.lobby_id),
            )

    @sio.on("accusation:vote")
    async def accusation_vote(sid: str, data: object = None) -> dict:
        """Send the new accusation:state; when everyone online accepted, also game:ended."""

        async def vote(
            db: AsyncSession, player: Player, payload: VoteAccusation
        ) -> accusation.VoteOutcome:
            return await accusation.vote(db, player, payload, _connected())

        try:
            _, outcome = await _apply(sid, data, VoteAccusation, vote)
        except Refused as refused:
            return _error(str(refused))
        await _send_vote_outcome(outcome)
        return _ok()

    async def _recount_votes(lobby_id: uuid.UUID) -> None:
        """A player left: if everyone still online already accepted, the game ends now."""
        async with _db() as db:
            outcome = await accusation.recount(db, lobby_id, _connected())
            await db.commit()
        if outcome is not None:
            await _send_vote_outcome(outcome)

    # --- interrogation ------------------------------------------------------------------

    # (lobby id, suspect id) pairs answering a question right now. One question at a time per
    # suspect, so two players cannot both use the last question during the AI call. In memory:
    # the backend runs a single process.
    answering: set[tuple[str, str]] = set()

    @sio.on("interrogation:ask")
    async def interrogation_ask(sid: str, data: object = None) -> dict:
        """interrogation:thinking, the AI call, then interrogation:answer to the whole lobby.

        If the AI does not answer, interrogation:unavailable instead; nothing is saved, so the
        question is not used.
        """
        try:
            ask = Ask.model_validate(data or {})
        except ValidationError:
            return _error("Invalid data.")
        lobby_id = (await sio.get_session(sid)).get("lobby_id")
        if lobby_id is None:
            return _error("You are not in a game.")
        busy = (lobby_id, ask.suspect)
        if busy in answering:
            return _error("The suspect is still answering another question.")
        answering.add(busy)
        try:
            return await _interrogate(sid, ask)
        finally:
            answering.discard(busy)

    async def _interrogate(sid: str, ask: Ask) -> dict:
        try:
            player, prepared = await _apply(sid, ask, Ask, interrogation.prepare)
        except Refused as refused:
            return _error(str(refused))
        room = lobby_room(player.lobby_id)
        suspect = SuspectRef(suspect=ask.suspect).model_dump(mode="json")
        await sio.emit("interrogation:thinking", suspect, room=room)

        async def save(db: AsyncSession, player: Player, _: Ask) -> InterrogationAnswer:
            return await interrogation.save(db, player, prepared, response)

        try:
            assert get_ai_client is not None, "create_socket_server needs get_ai_client"
            response = await get_ai_client().interrogate(prepared.request)
            _, answer = await _apply(sid, ask, Ask, save)
        except (httpx.HTTPError, ValueError, Refused) as error:
            logger.warning("suspect %s did not answer: %s", ask.suspect, error)
            message = str(error) if isinstance(error, Refused) else interrogation.UNAVAILABLE
            unavailable = SuspectUnavailable(suspect=ask.suspect, message=message)
            await sio.emit(
                "interrogation:unavailable", unavailable.model_dump(mode="json"), room=room
            )
            return _error(message)
        await sio.emit("interrogation:answer", answer.model_dump(mode="json"), room=room)
        return _ok()

    # FastAPI's lifespan owns this task and cancels it on shutdown.
    sio.lifecycle_worker = _lifecycle_worker  # type: ignore[attr-defined]
    return sio
