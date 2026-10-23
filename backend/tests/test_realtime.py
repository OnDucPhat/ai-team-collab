import asyncio
from contextlib import ExitStack
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.identity import AuthenticatedUser
from app.core.realtime import ConnectionManager, deny_channel_access
from app.features.auth import session
from app.features.realtime import router
from app.main import create_app

ORIGIN = {"origin": "http://testserver"}


@pytest.fixture
def socket_client(monkeypatch):
    user_id = uuid4()
    monkeypatch.setenv("SESSION_SECRET", "websocket-test-secret-at-least-32-bytes")
    monkeypatch.setattr(
        session, "_verified_identity", lambda *_: AuthenticatedUser(user_id)
    )
    app = create_app(channel_access=deny_channel_access)
    with TestClient(app) as client:
        client.cookies.set("session", session.create_session_token(user_id, 0))
        yield client, app


@pytest.mark.parametrize("origin", [None, "null", "https://foreign.example"])
def test_rejects_foreign_or_missing_origin(socket_client, origin):
    client, _ = socket_client
    with pytest.raises(WebSocketDisconnect) as closed:
        with client.websocket_connect(
            "/ws", headers={"origin": origin} if origin else {}
        ):
            pytest.fail("Untrusted origin connected")
    assert closed.value.code == 1008


@pytest.mark.parametrize("token", [None, "invalid"])
def test_rejects_missing_or_invalid_cookie(socket_client, token):
    client, _ = socket_client
    client.cookies.clear()
    if token:
        client.cookies.set("session", token)
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws?token=ignored", headers=ORIGIN):
            pytest.fail("Invalid session connected")


def test_connect_ping_disconnect_and_reconnect(socket_client):
    client, app = socket_client
    for _ in range(2):
        with client.websocket_connect("/ws", headers=ORIGIN) as socket:
            assert socket.receive_json() == {"type": "connection.ready", "payload": {}}
            socket.send_json({"type": "ping", "payload": {}})
            assert socket.receive_json() == {"type": "pong", "payload": {}}
    assert app.state.realtime.connection_count == 0


def test_explicit_deny_adapter_refuses_rooms(socket_client):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": str(uuid4())}}
        )
        assert socket.receive_json()["payload"]["code"] == "channel_unavailable"


def test_channel_list_notification_checks_access_without_joining_rooms(socket_client):
    client, app = socket_client
    workspace_id, channel_id = uuid4(), uuid4()
    allowed = True
    app.state.realtime.channel_list_access = lambda user, workspace, channel: (
        allowed and workspace == workspace_id and channel == channel_id
    )
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        client.portal.call(
            app.state.realtime.broadcast_channel_list, workspace_id, channel_id
        )
        assert socket.receive_json() == {
            "type": "channel.list_changed",
            "payload": {"workspace_id": str(workspace_id)},
        }
        allowed = False
        client.portal.call(
            app.state.realtime.broadcast_channel_list, workspace_id, channel_id
        )
        socket.send_json({"type": "ping", "payload": {}})
        assert socket.receive_json()["type"] == "pong"


def test_revoked_session_never_receives_channel_list_notification(
    socket_client, monkeypatch
):
    client, app = socket_client
    app.state.realtime.channel_list_access = lambda *_: True
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        monkeypatch.setattr(session, "_verified_identity", lambda *_: None)
        client.portal.call(app.state.realtime.broadcast_channel_list, uuid4(), uuid4())
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


@pytest.mark.parametrize("event_type", ["message.created", "message.thread_updated"])
def test_authorized_rooms_broadcast_and_recheck_access(socket_client, event_type):
    client, app = socket_client
    channel_id = uuid4()
    allowed = True
    app.state.realtime.channel_access = lambda user, channel: (
        allowed and channel == channel_id
    )
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": str(channel_id)}}
        )
        assert socket.receive_json()["type"] == "channel.joined"
        client.portal.call(
            app.state.realtime.broadcast, channel_id, event_type, {"id": "one"}
        )
        assert socket.receive_json() == {
            "type": event_type,
            "payload": {"id": "one", "channel_id": str(channel_id)},
        }
        allowed = False
        client.portal.call(
            app.state.realtime.broadcast,
            channel_id,
            event_type,
            {"id": "secret"},
        )
        assert socket.receive_json()["type"] == "channel.left"
        socket.send_json({"type": "ping", "payload": {}})
        assert socket.receive_json()["type"] == "pong"


@pytest.mark.parametrize(
    "frame",
    [
        "not json",
        "[]",
        '{"type":"message.created","payload":{}}',
        '{"type":"ping","payload":{},"user_id":"spoof"}',
    ],
)
def test_rejects_invalid_frames_and_client_broadcasts(socket_client, frame):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_text(frame)
        assert socket.receive_json()["payload"]["code"] == "invalid_frame"


def test_revoked_session_closes_existing_connection(socket_client, monkeypatch):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        monkeypatch.setattr(session, "_verified_identity", lambda *_: None)
        socket.send_json({"type": "ping", "payload": {}})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


def test_real_logout_revokes_socket(profile_client):
    with profile_client.websocket_connect("/ws", headers=ORIGIN) as socket:
        assert socket.receive_json()["type"] == "connection.ready"
        assert profile_client.post("/auth/logout").status_code == 204
        socket.send_json({"type": "ping", "payload": {}})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


def test_oversized_frame_closes_connection(socket_client):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_text("x" * 4097)
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 1009


def test_manager_shutdown_cleans_connections():
    class Socket:
        async def accept(self):
            pass

        async def close(self, code):
            self.code = code

    async def check():
        manager = ConnectionManager()
        socket = Socket()
        await manager.connect(socket, "test", uuid4())
        await manager.shutdown()
        assert socket.code == 1012
        assert manager.connection_count == 0

    asyncio.run(check())


def test_broadcast_isolated_to_joined_rooms_and_leave_cleans_up(socket_client):
    client, app = socket_client
    channel_id, other_channel = uuid4(), uuid4()
    app.state.realtime.channel_access = lambda *_: True
    with (
        client.websocket_connect("/ws", headers=ORIGIN) as first,
        client.websocket_connect("/ws", headers=ORIGIN) as second,
    ):
        for socket, channel in [(first, channel_id), (second, other_channel)]:
            socket.receive_json()
            socket.send_json(
                {"type": "channel.join", "payload": {"channel_id": str(channel)}}
            )
            assert socket.receive_json()["type"] == "channel.joined"
        client.portal.call(
            app.state.realtime.broadcast, channel_id, "message.updated", {}
        )
        assert first.receive_json()["type"] == "message.updated"
        second.send_json({"type": "ping", "payload": {}})
        assert second.receive_json()["type"] == "pong"
        first.send_json(
            {"type": "channel.leave", "payload": {"channel_id": str(channel_id)}}
        )
        assert first.receive_json()["type"] == "channel.left"
        client.portal.call(
            app.state.realtime.broadcast, channel_id, "message.deleted", {}
        )
        first.send_json({"type": "ping", "payload": {}})
        assert first.receive_json()["type"] == "pong"
    assert not app.state.realtime.rooms


def test_idle_socket_rechecks_revocation(socket_client, monkeypatch):
    client, _ = socket_client
    monkeypatch.setattr(router, "RECHECK_SECONDS", 0.02)
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        monkeypatch.setattr(session, "_verified_identity", lambda *_: None)
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


def test_broadcast_rechecks_revocation_before_sending_data(socket_client, monkeypatch):
    client, app = socket_client
    channel = uuid4()
    app.state.realtime.channel_access = lambda *_: True
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": str(channel)}}
        )
        socket.receive_json()
        monkeypatch.setattr(session, "_verified_identity", lambda *_: None)
        client.portal.call(app.state.realtime.broadcast, channel, "message.created", {})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


def test_connection_limit_and_cleanup(socket_client):
    client, app = socket_client
    with ExitStack() as stack:
        for _ in range(5):
            socket = stack.enter_context(
                client.websocket_connect("/ws", headers=ORIGIN)
            )
            socket.receive_json()
        with pytest.raises(WebSocketDisconnect) as closed:
            with client.websocket_connect("/ws", headers=ORIGIN):
                pytest.fail("Exceeded connection limit")
        assert closed.value.code == 1013
    assert app.state.realtime.connection_count == 0


def test_binary_frames_are_rejected(socket_client):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_bytes(b"binary")
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 1003


def test_command_rate_is_bounded(socket_client):
    client, _ = socket_client
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        for _ in range(60):
            socket.send_json({"type": "ping", "payload": {}})
            assert socket.receive_json()["type"] == "pong"
        socket.send_json({"type": "ping", "payload": {}})
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 1008
