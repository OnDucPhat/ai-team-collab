# Direct messages and group conversations (SCRUM-87)

Workspace members can talk privately with one other member (a direct message) or
with a small group of up to nine people, including themselves. Open
**Direct messages** from the channels page, or go to
`/app/workspaces/{workspace_id}/messages`. Select **New message**, choose people,
then **Start**. Choosing one person opens a direct message; choosing two to eight
opens a group conversation.

Starting a conversation with the same people again reopens the existing one. The
list shows the other participants' names and is ordered by latest message.

## Design

A conversation is a private `text` row in `channels` with `conversation_type` set to
`direct` or `group`, and its participants are `channel_members` rows. Messages,
thread replies, reactions, search, typing indicators and WebSocket rooms already
authorize on channel membership, so conversations reuse them unchanged, including
the frontend `MessageThread`.

The database guards conversation rows as well as the API. Triggers reject updates
to a conversation row and inserts or deletes of its participants, unless the
conversations service has set `app.conversation_write` for its own transaction.
Removing a workspace member or deleting the workspace still removes that person's
participation through the existing cascades.

Conversations are never channels to the channel API. Channel list, discovery,
detail, rename, topic, organization, archive, member management, join and leave
treat them as not found (404). Channel name uniqueness ignores them.

- A direct conversation's internal `name` is `direct:` followed by the two sorted
  user IDs. A partial unique index (`uq_channels_direct_key`) guarantees one
  conversation per pair even when two requests race.
- A group's internal `name` is `group:` plus a random UUID. The workspace lock
  serializes find-or-create, which reuses a group whose participant set is the same.
- Participants are fixed. Nobody can add, remove, leave or rename a conversation,
  and the database rejects those writes even when they come from an earlier app
  version (see Migration and rollback).
- Removing someone from the workspace removes their participation through the
  existing cascade; their messages stay. If they come back and start the direct
  message again, they rejoin the same conversation and its history.

## HTTP contract

Prefix: `/workspaces/{workspace_id}/conversations`. Every request requires a
session and current workspace membership; otherwise it returns 401 or 404.
Responses are no-store. Writes require the same-origin Origin check.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET` | — | `[Conversation]`, newest activity first, only conversations the caller is in |
| `POST` | `{user_ids: UUID[]}` with 1–8 IDs; the caller and duplicates are ignored | `201` new or `200` existing `Conversation` |
| `GET /{conversation_id}` | — | `Conversation`, or 404 if the caller is not a participant |

`Conversation` is
`{id, workspace_id, type: "direct" | "group", members: [{user_id, display_name}], created_at, last_message_at}`.
`members` includes the caller. `POST` returns 422 when no other person is chosen
and 404 when any chosen person is not a current workspace member.

Send and read messages with the existing message API, using the conversation ID
as the channel ID: `/workspaces/{workspace_id}/channels/{conversation_id}/messages`.

## Live updates

- An open conversation receives `message.created` and the other room events live,
  exactly like a channel.
- A new conversation sends the existing `channel.list_changed` event to its
  participants, so it appears in their lists without a refresh.
- Every new message or reply in a conversation also sends `conversation.activity`
  to each participant's connections, whether or not they have it open:
  `{workspace_id, conversation_id, from_me}`. It carries no message content; the
  server builds it from current membership and rechecks the session before
  sending. Clients re-fetch the list over REST.
- The conversation list re-sorts live and marks conversations with a **New** badge
  when someone else posts in one that is not open. Opening it clears the badge.
  On the channels page, the **Direct messages** link shows **New** too.
- Unread state lasts only for the current page visit. Read receipts and stored
  unread counts are not part of this story.

## Migration and rollback

Migration `e87d0001c001` runs after `b79e0055c001` and changes no existing row's
meaning:

- It adds the nullable `channels.conversation_type` column. Existing rows stay
  `NULL` and remain ordinary channels.
- It adds the check `conversation_private_text`, so a conversation is always a
  private `text` channel.
- It creates `uq_channels_direct_key` on `(workspace_id, name)` where
  `conversation_type = 'direct'`, so each pair has at most one direct conversation.
- It creates the guard triggers described under Design.

A database that already applied an earlier type-based revision of `e87d0001c001`
needs separate review before this revision is deployed.

### Previous app compatibility

These results come from a synthetic harness, not from the VPS. The previous
retained app (`develop` at `232417d8`) ran against the migrated schema with two
workspaces, 14 users, 11 conversations (9 in the first workspace, 2 in the second)
and 625 legacy messages.

- Reads: participants list channels and open their conversations with 200. In the
  earlier schema these reads returned 500. Non-participants get 404 for every
  conversation, and no conversation appears in their channel list. Across 14 users
  and 9 conversations there were no mismatches.
- Writes: none of the blocked writes changes a conversation. A plain participant
  gets 403 from the previous app's role check for rename, add member, remove member
  and archive, and 500 for leave. Owners and admins get HTTP 500 for rename, topic,
  organize, archive, add member, remove member and leave, because the database
  rejects the write and the transaction rolls back. These responses are fail-closed
  but not clean errors.
- Posting messages and adding reactions in a conversation still work with the
  previous app (201 and 200).
- After the previous app has written, the fixed app lists, reads, posts, reacts,
  creates and reopens conversations correctly, and outsiders still get 404.

Restrictions while the previous app is running:

- Participants see their conversations in its channel list as private text channels
  named with the internal key (`direct:` or `group:` followed by IDs). It has no
  conversation UI.
- The blocked writes return HTTP 500, so expect those responses in its logs.
- Messages and reactions are kept. Application rollback never downgrades the
  database automatically.

### Manual database downgrade

A manual downgrade to `b79e0055c001` deletes every conversation with its
participants, messages, thread replies and reactions, because the previous schema
cannot represent them. On the synthetic dataset it removed 11 conversations, 33
participant rows, 103 messages including replies, and 23 reactions. It kept 16
channels, 155 channel memberships, 625 messages, 365 reactions and 17 workspace
memberships. The previous app then read the downgraded schema with 200 on channel
endpoints.

Automated tests cover the guards (raw SQL writes to conversation rows are rejected),
the member removal and workspace deletion cascades, the downgrade, and the model
matching the migrations.
