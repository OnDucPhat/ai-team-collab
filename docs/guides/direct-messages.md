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

A conversation is stored as a member-only row in `channels` with `type` set to
`direct` or `group`, and its participants are `channel_members` rows. Messages,
thread replies, reactions, search, typing indicators and WebSocket rooms already
authorize on channel membership, so conversations reuse them unchanged, including
the frontend `MessageThread`.

Conversations are never channels to the channel API. Channel list, discovery,
detail, rename, topic, organization, archive, member management, join and leave
treat them as not found (404). Channel name uniqueness ignores them.

- A direct conversation's internal `name` is `direct:` followed by the two sorted
  user IDs. A partial unique index (`uq_channels_direct_key`) guarantees one
  conversation per pair even when two requests race.
- A group's internal `name` is `group:` plus a random UUID. The workspace lock
  serializes find-or-create, which reuses a group whose participant set is the same.
- Participants are fixed. Nobody can add, remove, leave or rename a conversation.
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

Migration `e87d0001c001` widens `ck_channels_type_valid` to accept `direct` and
`group` and adds the partial unique index. It changes no column and no existing row.

Compatibility with the previous retained app (rollback): the old app keeps
reading and writing text and announcement channels unchanged; it never writes the
new types or the indexed `direct:` keys. If the app is rolled back while
conversations exist, the old channel sidebar shows them to their participants
only, as private channels named with their internal key. Messages stay readable
by participants and invisible to everyone else. Admin participants could rename
or archive them through the old app. No data is lost.

A manual database downgrade deletes all conversations and their messages, because
the previous schema cannot represent them. Application rollback never downgrades
the database automatically.
