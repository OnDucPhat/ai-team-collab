# Send and receive text messages (SCRUM-63)

Select a channel to view its latest 50 messages. Send with Enter or the Send message
button; Shift+Enter inserts a newline. Text is rendered literally, including HTML,
and supports Unicode, up to 5,000 code points. Blank text and unsupported control
characters are rejected. Older history is available through Load older messages.
The current draft remains on a failed send; retrying unchanged text uses the same
request ID. Drafts are local to the mounted conversation and are cleared when
switching channels or losing access. Editing uncertain text starts a new request.

## HTTP contract

Both routes use `/workspaces/{workspace_id}/channels/{channel_id}/messages`, the
existing session cookie and no-store responses. Reading history, posting and room
joins require current workspace AND channel membership for public and private
channels alike. Public metadata/discovery remains visible to workspace members;
that visibility does not grant messaging access. Leaving or being removed from a
public channel revokes messaging just as it does for a private channel.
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
- `Message`: `{id, channel_id, author_id, author_name, content, created_at}`.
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
required by US-4.2; deleting a parent clears the link. Current sends leave it null; reply
endpoints and thread UI remain a separate story.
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
