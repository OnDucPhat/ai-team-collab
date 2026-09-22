# ADR-0002: WebSocket library

| | |
|---|---|
| Status | Accepted |
| Date | 2026-09-22 |
| Deciders | Tech Lead (Ôn Đức Phát) |
| Ticket | [SCRUM-25](https://6agents.atlassian.net/browse/SCRUM-25) |
| Related | [ADR-0001](0001-tech-stack.md); Story 4.1 in `qlda.pdf` |

## Context

M4 (real-time messaging, about 70 hours) needs a bidirectional channel per channel-room: authenticated connect, reconnect, and broadcast of `message.created`, `message.updated`, and `message.deleted`.

Story 4.1 already budgets the surrounding work: 4 hours to configure the socket server with CORS and auth, 4 hours for a client connection manager with reconnection, and 2 hours of connect / disconnect / reconnect tests. This spike only chooses the library. [ADR-0001](0001-tech-stack.md) fixed the backend as FastAPI, so the original "Socket.IO vs SignalR" question is no longer symmetric.

## Decision

Use the **WebSocket support built into FastAPI** (`fastapi.WebSocket` / Starlette). Do not add Socket.IO. Do not use SignalR.

The API exposes one endpoint, `GET /ws` upgraded to a WebSocket. Each frame is JSON:

```json
{ "type": "message.created", "payload": {} }
```

A connection manager in the API process maps `channel_id` to the set of open sockets and broadcasts to that set. The React client uses the browser `WebSocket` API, sends the existing httpOnly session cookie on the upgrade request, and reconnects with backoff. That client manager is the 4-hour frontend task already in Story 4.1.

Staging runs a single API process, so the in-memory room map is enough. More than one API process would need a pub/sub bus; that is a later decision, not a Sprint 1 one.

## Comparison

| | FastAPI WebSocket (chosen) | Socket.IO (`python-socketio`) | SignalR |
|---|---|---|---|
| Fits FastAPI | It is part of FastAPI | Mounts beside FastAPI as a second ASGI app and a second protocol | Assumes ASP.NET Core. A Python backend would be a second service |
| Rooms / broadcast | A dict of sockets per channel, written in the 4-hour server task | `enter_room` is built in | Groups are built in, on .NET |
| Reconnect | Implemented in the client manager Story 4.1 already estimates | `socket.io-client` reconnects for free | Client library reconnects for free, on the .NET stack |
| Auth | Upgrade request carries the httpOnly cookie; the same JWT check as REST | Works, but the default Engine.IO handshake is HTTP long-polling before the socket, so cookie and CORS setup is a second path | Cookie or token on the .NET hub |
| Extra dependency | None | `python-socketio` on the server and `socket.io-client` in React | A .NET process, or a non-official Python port |
| Multiple API processes | In-memory rooms break; needs pub/sub | Same, unless the Redis manager is added | Backplane required |

Socket.IO would save the room and reconnect code. Story 4.1 already pays for both, and it adds a protocol the rest of the API does not speak. SignalR pulls the realtime path off the FastAPI service that [ADR-0001](0001-tech-stack.md) just locked.

## Consequences

- [SCRUM-22](https://6agents.atlassian.net/browse/SCRUM-22) draws one realtime component inside the FastAPI process, not a Socket.IO or SignalR service.
- Backend work for Story 4.1 is CORS on the upgrade, JWT check on connect, and the channel room map. No `python-socketio` dependency.
- Frontend work is a small connection manager: open `/ws`, exponential backoff, resubscribe to the active channel after reconnect.
- Event names in the WBS stay the `type` field of the JSON frame. They are not Socket.IO event names.
- If the API is ever run with more than one worker, replace the in-memory map with a pub/sub bus in a new ADR. Do not reopen this choice just to scale.
