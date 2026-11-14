# WebSocket infrastructure

Implements ADR-0002 on the current `develop` architecture: native FastAPI `/ws`,
browser WebSocket, existing JWT cookie, one API worker, and same-origin proxies.
The `websockets` package supplies Uvicorn's wire transport; this is not Socket.IO.
No database migration or change to profile, invitations, defaults, or AI is needed.

## Connection and security

Connect to `ws://<public-host>/ws` locally or `wss://<public-host>/ws` on HTTPS.
Browsers send the httpOnly `session` cookie automatically. Never put a token or
user ID in a URL or frame. A missing/foreign/null Origin or invalid session is
rejected before upgrade. Origin must match the public request scheme and Host;
HTTP CORS middleware does not authorize WebSocket upgrades.

JWT signature, expiry, issuer, user existence and `session_version` use the existing
REST verification helpers. Accepted connections recheck before every command,
before every broadcast delivery, and after 30 seconds without incoming frames.
Logout and password reset therefore revoke open sockets too. A failed database
check closes the socket without sending channel data.

Limits per API process: 200 connections total, five per user, 20 rooms per socket,
60 client frames per minute, 4 KiB per incoming text frame, 64 KiB per published
event. Binary frames are unsupported. Sends time out after five seconds and failed
sockets are removed from every room. These bounds are a starting capacity policy,
not a measured VPS capacity guarantee. Use one worker; scaling needs the pub/sub
decision described in ADR-0002.

## Protocol

Every frame has exactly `type` and `payload`. Commands accepted from a client:

```json
{"type":"ping","payload":{}}
{"type":"channel.join","payload":{"channel_id":"<uuid>"}}
{"type":"channel.leave","payload":{"channel_id":"<uuid>"}}
{"type":"typing.start","payload":{"channel_id":"<uuid>"}}
{"type":"typing.stop","payload":{"channel_id":"<uuid>"}}
```

Server events:

| Type | Payload / meaning |
| --- | --- |
| `connection.ready` | `{}`; authenticated connection is usable |
| `pong` | `{}`; response to application heartbeat |
| `channel.joined` | `{channel_id}`; authorized room subscription |
| `channel.left` | `{channel_id}`; unsubscribed, including access revoked before delivery |
| `channel.list_changed` | `{workspace_id}`; refetch the workspace's visible active channels over REST |
| `error` | `{code: "invalid_frame"}` or `{code: "channel_unavailable", channel_id}` |
| `message.created`, `message.updated`, `message.deleted` | Server-owned message payload, with authoritative `channel_id` added by the manager |
| `message.reactions_updated` | `{channel_id, message_id}`; reload that message's canonical reactions over REST |
| `conversation.activity` | `{workspace_id, conversation_id, from_me}`; sent to every participant of a direct or group conversation after a new message, joined room or not; refetch the conversation list over REST (SCRUM-87) |
| `typing.started` | `{channel_id, user_id, display_name}`; another member is drafting in a joined room |
| `typing.stopped` | `{channel_id, user_id}`; that member cleared or sent the draft |

Unknown commands, extra envelope fields, invalid UUIDs and client-submitted message
events produce a generic error without echoing submitted content. Inaccessible and
nonexistent channels produce the same response. Repeated joins/leaves are safe.

Accepted sockets close with `4401` for expired/revoked identity, `1008` for frame
rate violations, `1003` for binary data, `1009` for oversized input, `1011` for a
verification outage, `1013` for slow clients, or `1012` during manager shutdown.
Pre-upgrade rejection is HTTP 403; browsers may surface it only as close `1006`.

## Channel list updates (SCRUM-55, SCRUM-58)

Workspace role changes also invalidate the affected user's channel capabilities
after commit, using the same `channel.list_changed` payload on authenticated
sessions. No role, channel identity or message content is carried. See
[announcement channels](announcement-channels.md) for posting authority and UI
refresh behavior.

Create, rename, topic updates and archive publish `channel.list_changed` only after the database
transaction commits. The payload contains just `workspace_id`, with no channel ID,
name, topic, visibility or content. `broadcast_channel_list(workspace_id, channel_id)`
checks each connected session again and uses `can_receive_channel_update` to read
current workspace membership and channel visibility in a short database session.
Public channels require workspace membership; private channels additionally require
channel membership, even for admins/owners. The check includes archived channels
so viewers receive the event that removes one from their sidebar. The channel ID
is used for server authorization only. This notification needs no room subscription
and grants no permission to read messages or join a room.

Delivery is best effort. Notification failures after commit are logged without
changing a successful REST response; reconnect/focus/manual refresh recover current
state. Authorization is checked immediately before each send; an event already in
transit cannot be recalled after concurrent revocation.

`ChannelsPage` owns a client for its mounted workspace. It reloads REST data on
`onReady` (including reconnect) and matching `channel.list_changed` events. It
aborts loads on workspace change, discards stale responses, and stops the client
on unmount or loss of REST access. Mutations perform their own final refresh so a
notification cannot overwrite pending form feedback. Session/access errors clear
the displayed channel data.

The header topic is reloaded from the channel REST response on these events,
reconnect and focus. No topic text is sent in a WebSocket payload. The
Members dialog reloads its REST data when the selected channel is refreshed;
closing it or changing channel aborts its request. Topic forms close when REST
revokes management permission; channel access loss clears the header and dialogs.

Membership add, self-join, remove and leave also publish after commit. The affected
user receives `channel.list_changed` on every authenticated session without a room
subscription, including after private access is removed. Other permitted viewers
receive the same event to refresh their member panel. Remove/leave first remove
all affected sockets from the room, then send `channel.left` to previously joined
sessions. No member identities or channel metadata are included in the sidebar
event. Notification failure preserves the committed HTTP result; reconnect/focus
recovers state. See [channel membership](channel-members.md).

## Text messaging (SCRUM-63)

`create_app` connects rooms to `can_access_channel`, which reads current workspace
membership, active channel status and the shared message REST membership predicate
in a short database session. Both public and private channels require channel
membership, including for owners/admins; metadata visibility is separate. The standalone manager
still defaults to deny when no adapter is supplied. Joins and each delivery recheck
access; revoked viewers receive `channel.left` instead of message content.

See [text messaging](text-messaging.md) for the HTTP contract and migration evidence.

After a message transaction successfully commits, publish from the application's
event loop:

```python
await request.app.state.realtime.broadcast(
    channel_id, "message.created", public_message_payload
)
```

Do not publish before commit or pass private fields in the payload. A synchronous
REST handler must explicitly hand publishing to the application's event loop;
do not create a separate loop for the shared manager. This transport has no durable
queue, delivery acknowledgement or replay. On reconnect, reload messages over REST
and reconcile by message ID. Access is checked immediately before delivery, but a
message already in transit cannot be recalled after a concurrent revocation.

## Typing indicator (SCRUM-76)

`typing.start` and `typing.stop` name only a channel the socket has already joined;
any other field is an `invalid_frame`. They are commands, not events: the manager
builds `typing.started`/`typing.stopped` from the verified session (`user_id`) and
the `member_name` adapter (`display_name` from the users table), so a client cannot
choose who appears to type or publish content. A command for a room the socket has
not joined is ignored. The sender's access is rechecked first; a revoked sender
gets `channel.left` and nothing is relayed. Delivery reuses the message broadcast
path, so each recipient is re-authenticated and re-authorized, and recipients who
lost access get `channel.left`. Every socket of the typing user is skipped.

Typing state is ephemeral: nothing is stored, and nothing is sent on disconnect.
MessageThread sends `typing.start` when the draft becomes non-blank and again at
most every 3 seconds while it changes, and `typing.stop` when the draft is cleared
or sent. Viewers drop a member after 6 seconds without a signal, on
`typing.stopped`, or when that member's `message.created` arrives. Replies in a
thread do not signal. These commands count toward the 60 frames per minute limit;
the 3-second refresh keeps a typist near 20.

## Browser integration

`frontend/src/lib/realtime.ts` exports `RealtimeClient`. Create it inside the
authenticated feature lifecycle, call `start()`, select a room with
`setChannel(channelId)`, and call `stop()` on logout/unmount/account change.
Keep one instance per mounted consumer, not a global singleton carrying an old
account's selection. `setChannel(null)` leaves the current room.

Options expose `onState`, `onEvent`, and `onReady`. Use `onReady` to refetch canonical
REST data after every connection; `onEvent` receives server channel/message events.
There is no public arbitrary-send method; `setTyping(active)` sends only the typing
command for the selected room, and only while connected. The client derives `/ws` from the page's
origin and never reads cookies or accepts an external server URL.

Reconnect uses exponential backoff with jitter (initial 0.5â€“1 second, capped at
15â€“30 seconds), at most eight retries without reaching ready. Authentication/policy
closes stop retries. A ten-second ready deadline and 20-second application heartbeat
detect stalled connections. The currently selected room is rejoined after ready;
commands from the disconnected period are not queued or replayed.

No socket is opened by the landing page or workspace directory. The Channels page
owns its list-notification client; the selected MessageThread owns a room client.
Both stop on unmount/access loss. This consumes two of the five connections per
user per process while viewing a conversation. The app layer composes the features.
MessageThread refreshes history after `channel.joined`, including reconnects, to
close the snapshot/subscription gap, and reconciles messages by authoritative ID.

## Deployment and checks

Vite's `/ws` proxy has `ws: true` and `changeOrigin: false`, preserving browser
Origin and session cookies. The existing Caddy backend matcher already includes
`/ws`; its reverse proxy supports upgrades. Preserve public Host and trusted
forwarded scheme, and keep the backend private as in ADR-0006. No receiver update
is required for this route.

Both Docker startup commands configure `--ws websockets --ws-max-size 4096
--ws-max-queue 16 --ws-ping-interval 20 --ws-ping-timeout 20`. For a host-run backend,
append those flags to the documented Uvicorn command too. Reinstall dependencies
or rebuild images before starting; plain Uvicorn alone does not install a socket
transport.

Run the normal checks documented in AGENTS.md. Backend socket tests include a real
login/logout database case when `TEST_DATABASE_URL` points at disposable PostgreSQL.
Frontend tests exercise backoff, room restoration, lifecycle cleanup and upgrades
through the actual Vite proxy, plus sidebar refresh on events/reconnect and ignored
responses after workspace changes. Channel tests cover notification isolation,
archive visibility and revoked sessions. The production smoke script uses the built backend
image and Caddy to verify authenticated connect, reconnect, foreign-Origin rejection
and logout revocation, alongside the existing HTTP checks. Never use a shared or
production database for these tests. Smoke services use a private Docker bridge
and loopback-only published ports; the generated proxy uses the test API's container
address in place of the VPS loopback upstream, so Docker Desktop is supported too.
