# Text messages and threaded replies (SCRUM-63/64)

Select a channel to view its latest 50 messages. Send with Enter or the Send message
button; Shift+Enter inserts a newline. Text is rendered literally, including HTML,
and supports Unicode, up to 5,000 code points. Blank text and unsupported control
characters are rejected. Older history is available through Load older messages.
The current draft remains on a failed send; retrying unchanged text uses the same
request ID. Drafts are local to the mounted conversation and are cleared when
switching channels or losing access. Editing uncertain text starts a new request.

## HTTP contract

Announcement posting restrictions and the two-release creation gate are described
in [announcement channels](announcement-channels.md). Both root and reply sends
use the same enforcement; reading and reactions retain their access checks.

Both routes use `/workspaces/{workspace_id}/channels/{channel_id}/messages`, the
existing session cookie and no-store responses. Reading history, posting and room
joins require current workspace AND channel membership for public and private
channels alike. Public metadata/discovery remains visible to workspace members;
that visibility does not grant messaging access. Leaving or being removed from a
public channel revokes messaging just as it does for a private channel.
Channel responses carry `is_member`; for a listed public channel the caller has
not joined, the Channels page shows a Join channel prompt instead of loading the
conversation. Joining (the SCRUM-61 endpoint) refreshes the list and mounts the
conversation live. An unavailable conversation keeps Refresh messages enabled,
which restarts the conversation and rechecks access.
Archived/inaccessible channels return 404. POST requires the public same-origin
Origin header. No frontend database keys or direct DB access.

- `POST`: `{content: string, client_request_id: UUID}` returns 201 with the message.
  The server supplies author identity, message ID and timestamp. Additional fields
  are rejected. Reusing the request ID for the same author/channel/text returns
  the same message; different text returns 409. Retries are serialized with the
  existing workspace/channel locks, including concurrent submissions.
- `GET`: optional `limit` (1–100, default 50) and `before` (message UUID) return
  `{items: Message[], next_before: UUID | null}`. Each page is oldest-first; the
  cursor selects strictly older `(created_at, id)` rows within this channel.
  A foreign/nonexistent cursor returns 404. New sends cannot shift older pages.
- `Message`: `{id, channel_id, author_id, author_name, content, created_at, parent_message_id, reply_count}`.
  Root parent IDs are null; replies carry their root ID. Counts are computed by the server.
  Author names reflect the current profile when history is loaded.

After commit, the server publishes `message.created` with the same message shape.
Browsers cannot publish message events. Delivery is best effort: a notification
failure does not turn a persisted write into an error. Refresh, focus or reconnect
loads canonical history. Reconnect resets the visible history to the latest page;
older pages remain available through the cursor. Events and HTTP responses merge
by ID, including events arriving while a history request is in flight. An active
reader is not scrolled to the bottom by new messages unless already near it.

## Migration and rollback compatibility

Revision `0009` only adds `messages`, its constraints and history index. It does
not alter existing tables, columns, data or endpoints. Row-level security is
on with no client policies; the backend database role remains the sole access
path. Messages reference channels (cascade on channel deletion) and users. The
nullable `parent_message_id` self-reference reserves the thread relationship
required by US-4.2; deleting a parent clears the link. Root sends leave it null; one-level replies reuse it without a schema change.
Archiving a channel retains its messages but blocks reads, sends and room joins.

The current and previous retained applications can continue using their existing
schema and API contracts after upgrade; they simply do not read the new table.
Application rollback must retain revision 0009 and message rows. Do not downgrade
the database as part of an application rollback. An explicit Alembic downgrade
removes messages and is only suitable for disposable test data or a maintenance
plan that addresses data loss.

Evidence: migration metadata comparison and round-trip tests; a compatibility test
creates channels at revision 0008, upgrades and exercises the existing rename/read
contracts; the full channel suite runs against the expanded schema. Authorization,
public/private membership revocation during live delivery, concurrent retry,
pagination, input validation, origin rejection and notification-failure tests run against
disposable PostgreSQL. Frontend tests cover composer behavior and reconciliation.

Revision 0009 is still unmerged and has not entered the develop auto-deployment
path. These schema corrections update that initial migration. A disposable local
database that already applied the earlier PR version must be recreated before
reapplying it; Alembic does not rerun a revision already marked as applied.


## One-level replies (SCRUM-64)

Root history excludes replies. Choose Reply (or the reply count) to open a thread
with the parent, paginated reply history and its own composer. Escape or Close
replies closes the panel and returns keyboard focus to its trigger. Changing
channel/parent or losing access clears the thread and its draft and aborts pending
requests. Failed sends retain the exact draft and retry identity.

`GET /messages/{parent_message_id}/replies` accepts the same bounded `before`/`limit`
parameters and chronological page ordering as root history. It returns
`{items, next_before, parent}`: `parent` is an additive canonical root snapshot so
refreshing an older thread can reconcile its count without discarding or scrolling
the loaded root history. The main history page shape is unchanged. Counts use SQL
aggregates in a bounded query set, rather than fetching all replies or one query
per root. Reply cursors must belong to this exact parent; root cursors must be roots.

`POST /messages/{parent_message_id}/replies` accepts the existing send body and
returns the reply. Both methods check current channel/workspace membership before
looking up the root. Missing, foreign-channel and nested parents return 404. Same
origin, archived-channel denial and the 5,000-code-point validation apply. Retry
identity includes the parent: reusing an author/channel request ID for another
thread or a root, even with identical text, returns 409.

A created reply broadcasts `message.created` with its parent ID followed by
`message.thread_updated` with the parent snapshot. Replies never appear as root
bubbles. Live snapshots merge counts monotonically to tolerate reversed delivery;
a bounded canonical thread refresh reconciles the parent and replies on focus,
reconnect and explicit refresh. HTTP sends and WebSocket events reconcile by ID,
without incrementing counts twice. Notification failure does not undo a committed
reply. Frontend parsers continue to accept older fixtures without the two new
message fields (equivalent to null parent and zero count).

### Author roles (SCRUM-66)

Responses expose `author_role` from current workspace membership (`owner`, `admin`, `member`, or null for former members). Historical authors remain visible after leaving. Root messages and replies share accessible role labels and theme-aware author colors; color never grants permissions.

### Channel search (SCRUM-67)

Submit Search this channel to search root messages and replies with a literal, case-insensitive substring. Queries are trimmed and limited to 200 Unicode characters. `%` and `_` are ordinary characters. Results show newest first, with an opaque message-ID cursor and up to 100 results per page (50 by default). A cursor must match both the channel and query.

`GET .../messages/search?q=...&before=...&limit=...` returns MessagePage. Every read rechecks current workspace/channel membership and rejects archived channels; responses are no-store.

Open message loads a bounded context window around the selected message. `GET .../messages/{id}/context` resolves a reply to its root and returns at most 25 older roots, the root, and 24 newer roots. `GET .../messages/{parent}/replies/context?target={reply}` returns the same bounds for replies plus the canonical parent. Both validate channel, parent and target. Context pages are chronological and retain `next_before` for older history. No client-side full-history fetch is needed.

The selected message is highlighted and keyboard focused. Focus/reconnect refresh keeps its context; incoming messages do not scroll it away. Back to latest messages restores normal history. Search requests are cancelled on reset, channel change and access loss.
