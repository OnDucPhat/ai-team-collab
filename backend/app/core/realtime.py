"""Single-process channel rooms. Only trusted server code can publish events."""

import asyncio
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import UUID

from fastapi import WebSocket, WebSocketDisconnect
from jwt import InvalidTokenError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.features.auth.session import verify_session_token

ChannelAccess = Callable[[UUID, UUID], bool]
ChannelListAccess = Callable[[UUID, UUID, UUID], bool]
MemberName = Callable[[UUID], str | None]
# Returns (workspace_id, participant IDs) for a conversation, or None otherwise.
ConversationMembers = Callable[[UUID], tuple[UUID, set[UUID]] | None]
MESSAGE_EVENTS = frozenset(
    {
        "message.created",
        "message.updated",
        "message.deleted",
        "message.thread_updated",
        "message.reactions_updated",
    }
)
MAX_CONNECTIONS = 200
MAX_USER_CONNECTIONS = 5
MAX_ROOMS = 20
SEND_TIMEOUT = 5


def deny_channel_access(user_id: UUID, channel_id: UUID) -> bool:
    # Managers without an explicit authorization adapter must fail closed.
    return False


def deny_channel_list_access(
    user_id: UUID, workspace_id: UUID, channel_id: UUID
) -> bool:
    return False


def unknown_member_name(user_id: UUID) -> str | None:
    return None


@dataclass(eq=False)
class Connection:
    socket: WebSocket
    token: str = field(repr=False)
    user_id: UUID
    rooms: set[UUID] = field(default_factory=set)
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class ConnectionManager:
    # Set by the application; without it no conversation activity is announced.
    conversation_members: ConversationMembers | None = None

    def __init__(
        self,
        channel_access: ChannelAccess = deny_channel_access,
        channel_list_access: ChannelListAccess = deny_channel_list_access,
        member_name: MemberName = unknown_member_name,
    ):
        self.channel_access = channel_access
        self.channel_list_access = channel_list_access
        self.member_name = member_name
        self.connections: set[Connection] = set()
        self.rooms: dict[UUID, set[Connection]] = {}

    @property
    def connection_count(self) -> int:
        return len(self.connections)

    async def connect(
        self, socket: WebSocket, token: str, user_id: UUID
    ) -> Connection | None:
        if (
            len(self.connections) >= MAX_CONNECTIONS
            or sum(connection.user_id == user_id for connection in self.connections)
            >= MAX_USER_CONNECTIONS
        ):
            await socket.close(code=1013)
            return None
        connection = Connection(socket, token, user_id)
        self.connections.add(connection)
        try:
            await socket.accept()
        except BaseException:
            self.remove(connection)
            raise
        return connection

    def remove(self, connection: Connection) -> None:
        self.connections.discard(connection)
        for channel_id in tuple(connection.rooms):
            self.leave(connection, channel_id)

    def leave(self, connection: Connection, channel_id: UUID) -> None:
        connection.rooms.discard(channel_id)
        room = self.rooms.get(channel_id)
        if room is not None:
            room.discard(connection)
            if not room:
                del self.rooms[channel_id]

    async def close(self, connection: Connection, code: int) -> None:
        self.remove(connection)
        try:
            async with asyncio.timeout(SEND_TIMEOUT):
                async with connection.send_lock:
                    await connection.socket.close(code=code)
        except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
            pass

    async def send(self, connection: Connection, event: dict) -> bool:
        try:
            async with asyncio.timeout(SEND_TIMEOUT):
                async with connection.send_lock:
                    if connection not in self.connections:
                        return False
                    await connection.socket.send_json(event)
            return True
        except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
            await self.close(connection, 1013)
            return False

    async def authenticated(self, connection: Connection) -> bool:
        try:
            user = await run_in_threadpool(verify_session_token, connection.token)
        except InvalidTokenError:
            user = None
        except (RuntimeError, SQLAlchemyError):
            await self.close(connection, 1011)
            return False
        if user is None or user.id != connection.user_id:
            await self.close(connection, 4401)
            return False
        return connection in self.connections

    async def authorized(self, connection: Connection, channel_id: UUID) -> bool:
        try:
            return await run_in_threadpool(
                self.channel_access, connection.user_id, channel_id
            )
        except (RuntimeError, SQLAlchemyError):
            await self.close(connection, 1011)
            return False

    async def join(self, connection: Connection, channel_id: UUID) -> bool:
        if not await self.authorized(connection, channel_id):
            return False
        if connection not in self.connections or len(connection.rooms) >= MAX_ROOMS:
            return channel_id in connection.rooms
        connection.rooms.add(channel_id)
        self.rooms.setdefault(channel_id, set()).add(connection)
        return True

    async def typing(
        self, connection: Connection, channel_id: UUID, active: bool
    ) -> None:
        """Relay a typing state built from the session; the client names only a room."""
        if channel_id not in connection.rooms:
            return
        if not await self.authorized(connection, channel_id):
            await self.revoke_room(connection, channel_id)
            return
        payload = {"channel_id": str(channel_id), "user_id": str(connection.user_id)}
        if active:
            try:
                name = await run_in_threadpool(self.member_name, connection.user_id)
            except (RuntimeError, SQLAlchemyError):
                await self.close(connection, 1011)
                return
            if name is None:
                return
            payload["display_name"] = name
        event = {
            "type": "typing.started" if active else "typing.stopped",
            "payload": payload,
        }
        # Every tab of the typing user is excluded, not just this socket.
        await self.deliver_to_room(channel_id, event, skip_user=connection.user_id)

    async def broadcast(self, channel_id: UUID, event_type: str, payload: dict) -> None:
        """Call after a committed message write, on the application's event loop."""
        if event_type not in MESSAGE_EVENTS:
            raise ValueError("Unsupported server event")
        event = {
            "type": event_type,
            "payload": {**payload, "channel_id": str(channel_id)},
        }
        if len(json.dumps(event).encode()) > 65536:
            raise ValueError("Server event exceeds 64 KiB")
        await self.deliver_to_room(channel_id, event)
        if event_type == "message.created":
            await self.notify_conversation(channel_id, payload.get("author_id"))

    async def notify_conversation(
        self, conversation_id: UUID, author_id: object = None
    ) -> None:
        """Tell every participant, in any room or none, that a conversation changed.

        The event names the conversation only; clients fetch content over REST.
        """
        lookup = self.conversation_members
        if lookup is None:
            return
        try:
            found = await run_in_threadpool(lookup, conversation_id)
        except (RuntimeError, SQLAlchemyError):
            # Room delivery already happened; the list catches up on refresh.
            return
        if found is None:
            return
        workspace_id, participants = found

        async def deliver(connection: Connection) -> None:
            if not await self.authenticated(connection):
                return
            await self.send(
                connection,
                {
                    "type": "conversation.activity",
                    "payload": {
                        "workspace_id": str(workspace_id),
                        "conversation_id": str(conversation_id),
                        "from_me": str(connection.user_id) == author_id,
                    },
                },
            )

        await asyncio.gather(
            *(deliver(c) for c in tuple(self.connections) if c.user_id in participants)
        )

    async def deliver_to_room(
        self, channel_id: UUID, event: dict, skip_user: UUID | None = None
    ) -> None:
        async def deliver(connection: Connection) -> None:
            if not await self.authenticated(connection):
                return
            if not await self.authorized(connection, channel_id):
                await self.revoke_room(connection, channel_id)
                return
            if channel_id in connection.rooms:
                await self.send(connection, event)

        await asyncio.gather(
            *(
                deliver(c)
                for c in tuple(self.rooms.get(channel_id, ()))
                if c.user_id != skip_user
            )
        )

    async def revoke_room(self, connection: Connection, channel_id: UUID) -> None:
        self.leave(connection, channel_id)
        await self.send(
            connection,
            {"type": "channel.left", "payload": {"channel_id": str(channel_id)}},
        )

    async def broadcast_channel_list(
        self, workspace_id: UUID, channel_id: UUID, skip_user: UUID | None = None
    ) -> None:
        """Invalidate permitted viewers' sidebars after a committed channel write."""

        async def deliver(connection: Connection) -> None:
            if not await self.authenticated(connection):
                return
            try:
                allowed = await run_in_threadpool(
                    self.channel_list_access,
                    connection.user_id,
                    workspace_id,
                    channel_id,
                )
            except (RuntimeError, SQLAlchemyError):
                await self.close(connection, 1011)
                return
            if allowed:
                await self.send(
                    connection,
                    {
                        "type": "channel.list_changed",
                        "payload": {"workspace_id": str(workspace_id)},
                    },
                )

        await asyncio.gather(
            *(deliver(c) for c in tuple(self.connections) if c.user_id != skip_user)
        )

    async def channel_membership_changed(
        self,
        workspace_id: UUID,
        channel_id: UUID,
        user_id: UUID,
        removed: bool = False,
    ) -> None:
        targets = [c for c in tuple(self.connections) if c.user_id == user_id]
        joined = [c for c in targets if channel_id in c.rooms] if removed else []
        # Remove every tab synchronously before any notification can yield.
        for connection in joined:
            self.leave(connection, channel_id)

        async def revoke(connection: Connection) -> None:
            if await self.authenticated(connection):
                await self.send(
                    connection,
                    {
                        "type": "channel.left",
                        "payload": {"channel_id": str(channel_id)},
                    },
                )

        await asyncio.gather(*(revoke(c) for c in joined))
        # A removed private member no longer passes the visibility predicate.
        await self.invalidate_channel_permissions(workspace_id, user_id)
        await self.broadcast_channel_list(workspace_id, channel_id, skip_user=user_id)

    async def invalidate_channel_permissions(
        self, workspace_id: UUID, user_id: UUID
    ) -> None:
        """Notify only the affected user's sessions after a role change commits."""

        async def deliver(connection: Connection) -> None:
            if await self.authenticated(connection):
                await self.send(
                    connection,
                    {
                        "type": "channel.list_changed",
                        "payload": {"workspace_id": str(workspace_id)},
                    },
                )

        await asyncio.gather(
            *(deliver(c) for c in tuple(self.connections) if c.user_id == user_id)
        )

    async def shutdown(self) -> None:
        await asyncio.gather(*(self.close(c, 1012) for c in tuple(self.connections)))

    async def notify_mentions(
        self, workspace_id: UUID, channel_id: UUID, recipients: set[UUID]
    ) -> None:
        async def deliver(connection: Connection) -> None:
            if await self.authenticated(connection) and await self.authorized(
                connection, channel_id
            ):
                await self.send(
                    connection,
                    {
                        "type": "notification.changed",
                        "payload": {"workspace_id": str(workspace_id)},
                    },
                )

        await asyncio.gather(
            *(deliver(c) for c in tuple(self.connections) if c.user_id in recipients)
        )
