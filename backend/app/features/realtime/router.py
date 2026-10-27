"""Authenticated same-origin WebSocket transport; message writes remain REST-owned."""

import asyncio
import json
import time
from uuid import UUID

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from jwt import InvalidTokenError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.core.realtime import ConnectionManager
from app.features.auth.session import SESSION_COOKIE, verify_session_token

router = APIRouter()
RECHECK_SECONDS = 30
MAX_FRAME_BYTES = 4096
MAX_FRAMES_PER_MINUTE = 60
TARGETED_COMMANDS = ("channel.join", "channel.leave", "typing.start", "typing.stop")


def parse_frame(raw: str) -> tuple[str, UUID | None]:
    frame = json.loads(raw)
    if not isinstance(frame, dict) or set(frame) != {"type", "payload"}:
        raise ValueError("Invalid envelope")
    kind, payload = frame["type"], frame["payload"]
    if kind == "ping" and payload == {}:
        return kind, None
    if (
        kind not in TARGETED_COMMANDS
        or not isinstance(payload, dict)
        or set(payload) != {"channel_id"}
        or not isinstance(payload["channel_id"], str)
    ):
        raise ValueError("Invalid command")
    return kind, UUID(payload["channel_id"])


@router.websocket("/ws")
async def websocket_endpoint(socket: WebSocket) -> None:
    scheme = "https" if socket.url.scheme == "wss" else "http"
    origin = f"{scheme}://{socket.url.netloc}"
    if socket.headers.get("origin") != origin:
        await socket.close(code=1008)
        return
    token = socket.cookies.get(SESSION_COOKIE)
    try:
        user = await run_in_threadpool(verify_session_token, token) if token else None
    except InvalidTokenError:
        user = None
    except (RuntimeError, SQLAlchemyError):
        await socket.close(code=1011)
        return
    if user is None:
        await socket.close(code=1008)
        return
    manager: ConnectionManager = socket.app.state.realtime
    connection = await manager.connect(socket, token, user.id)
    if connection is None:
        return
    window, frames = time.monotonic(), 0
    try:
        if not await manager.send(
            connection, {"type": "connection.ready", "payload": {}}
        ):
            return
        while connection in manager.connections:
            try:
                async with asyncio.timeout(RECHECK_SECONDS):
                    message = await socket.receive()
            except TimeoutError:
                if not await manager.authenticated(connection):
                    return
                continue
            if message["type"] == "websocket.disconnect":
                return
            raw = message.get("text")
            if raw is None:
                await manager.close(connection, 1003)
                return
            if len(raw.encode()) > MAX_FRAME_BYTES:
                await manager.close(connection, 1009)
                return
            now = time.monotonic()
            if now - window >= 60:
                window, frames = now, 0
            frames += 1
            if frames > MAX_FRAMES_PER_MINUTE:
                await manager.close(connection, 1008)
                return
            if not await manager.authenticated(connection):
                return
            try:
                kind, channel_id = parse_frame(raw)
            except (ValueError, TypeError, RecursionError):
                await manager.send(
                    connection, {"type": "error", "payload": {"code": "invalid_frame"}}
                )
                continue
            if kind == "ping":
                await manager.send(connection, {"type": "pong", "payload": {}})
            elif kind in ("typing.start", "typing.stop"):
                await manager.typing(connection, channel_id, kind == "typing.start")
            elif kind == "channel.leave":
                manager.leave(connection, channel_id)
                await manager.send(
                    connection,
                    {
                        "type": "channel.left",
                        "payload": {"channel_id": str(channel_id)},
                    },
                )
            elif await manager.join(connection, channel_id):
                await manager.send(
                    connection,
                    {
                        "type": "channel.joined",
                        "payload": {"channel_id": str(channel_id)},
                    },
                )
            else:
                await manager.send(
                    connection,
                    {
                        "type": "error",
                        "payload": {
                            "code": "channel_unavailable",
                            "channel_id": str(channel_id),
                        },
                    },
                )
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        manager.remove(connection)
