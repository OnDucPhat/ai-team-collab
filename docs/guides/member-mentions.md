# Member mentions and notifications

In a channel message or reply, type `@` and select a channel member. Use the arrow
keys and Enter/Tab, or click a suggestion. Escape closes suggestions. Text such as
an email address or a manually typed `@name` does not notify anyone. Editing a
selected name removes its mention identity. Names stay readable in history and
search, including after an application rollback.

The workspace navigation shows **Notifications** with the unread count. Open it
to view mentions, mark an item as read, or open the exact message. Reply links
open their parent thread and focus the reply. Reading is explicit; opening the
panel or message does not mark every item read. Each workspace has its own inbox.

## HTTP contract

All endpoints use the existing session cookie, backend authorization and
`Cache-Control: no-store`. Writes require the same-origin check.

- `GET /workspaces/{w}/channels/{c}/messages/mention-members?q=...` searches the
  current channel membership by display name. It returns at most 20
  `{id, display_name}` records, ordered by name and ID; the query is at most 100
  characters. It requires membership even for public channels.
- Message/reply POST bodies accept optional `mentions`, default `[]`: up to 50
  `{user_id, start, end}` entries. Offsets are Unicode code points, start inclusive
  and end exclusive, ordered and nonoverlapping. Each selected substring must
  equal `@` plus that current member's display name. Invalid names, offsets or
  recipients return 422 before either the message or notification is saved.
  Existing posting rules, including announcement restrictions, still apply.
- Message responses include `mentions`; existing unannotated text remains plain.
  Retries compare the text, parent and mentions using the same client request ID.
  A changed payload returns 409. Repeating a send cannot create a second message
  or notification. Mentioning oneself produces no notification; repeated mentions
  of one member in a message produce one notification.
- `GET /workspaces/{w}/notifications?before={id}&limit=20` returns
  `{items, next_before, unread_count}`. Limit is 1–50. Items contain `id`,
  `message_id`, `channel_id`, `channel_name`, nullable `conversation_type`
  (`direct` or `group`), `parent_message_id`, `author_name`, `content`,
  `created_at`, and nullable `read_at`. Newest items come first; the count
  covers all currently accessible unread items in that workspace. Deleted
  messages are excluded. Conversation mentions open `/messages/{id}`; channel
  mentions open `/channels/{id}`. Editing a message never creates notifications
  and drops mention ranges that no longer equal `@display_name`.
- `PUT /workspaces/{w}/notifications/{id}/read` returns the updated item. It is
  idempotent and preserves the first read timestamp. Other users' IDs and items
  whose channel access was lost return 404.

Both inbox listing and read updates check current workspace and channel
membership. Archived channels and soft-deleted messages are excluded. Workspace
owners/admins do not bypass private membership. Notifications are persisted in
the same transaction as the message; there are no email or browser push
deliveries in this change.

## Live delivery and recovery

The server sends `notification.changed` with only `{workspace_id}` to authenticated
sockets of the recipients after commit, rechecking channel access at delivery.
No room subscription is necessary. Clients cannot publish this event. Delivery
failure does not undo a saved message. The Channels page reuses its existing
socket to invalidate the inbox and refreshes after reconnect or channel changes;
the inbox also reloads on focus, every 30 seconds while visible, and on explicit
refresh. It opens no additional socket. Read updates invalidate the reader's
other tabs. Authentication/access failures clear retained notification content.

## Migration and rollback

Apply `alembic upgrade head` before starting the new backend. Revision
`b80e0045c001` follows `c5d83e7f1a20`, adding `messages.mentions JSONB NOT NULL`
DEFAULT '[]'` and the RLS-enabled `mention_notifications` table. Each
message/recipient pair is unique. Soft-deleting a message clears its mentions
and mention notifications in the same transaction; the message row stays so
replies keep their thread. User deletion still cascades notification rows.
No existing content or contracts are removed.

The preceding app can still read plain `content` and insert messages without
`mentions` after expansion; the server default fills `[]`. Legacy updates do not
erase mention metadata. The migration compatibility test exercises writes both
before and after expansion, and the normal migration test compares ORM metadata
with the schema. Application rollback retains the added column/table; never
downgrade the database during automatic deployment. Old app sends do not generate
mentions, and notifications saved by the new app remain available on re-upgrade.

Feature checks live in `backend/tests/test_mentions.py`, the migration tests,
`MessageMentions.test.tsx`, `MessageThread.test.tsx`, `ChannelsFlow.test.tsx`, and
`NotificationsButton.test.tsx`. Run the standard checks documented in AGENTS.md.
