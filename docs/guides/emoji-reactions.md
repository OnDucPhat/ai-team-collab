# Emoji reactions (SCRUM-79 / US-4.4)

Channel members can react to root messages and thread replies, including in
announcement channels where they cannot post. A person may use several different
emoji, with one reaction per emoji. Selecting an existing own reaction removes it.
Counts and the current viewer's selected state appear beside each emoji. Hover or
focus shows who reacted; **View reactions** opens a keyboard-accessible, paginated
people dialog on every screen size.

The full searchable/category picker is loaded on demand. It uses native glyphs,
the system light/dark preference, and Unicode Emoji 16.0, including supported skin
tones, flags and ZWJ sequences. Native rendering depends on the operating system;
the picker filters unsupported glyphs. No emoji image CDN is used.

## HTTP contract

All paths below share the prefix
`/workspaces/{workspace_id}/channels/{channel_id}/messages`.
Every request verifies the current session and both workspace and channel
membership, including public channels and privileged workspace roles. Archived,
foreign and inaccessible resources return 404. Missing/expired identity returns
401. Writes require the existing same-origin Origin check. Responses are no-store.
Announcement `can_post` is deliberately separate from reaction permission.

| Method and suffix | Request | Response |
| --- | --- | --- |
| `GET /reactions` | Repeated `message_ids` UUID query parameters, 1–100 IDs | `{items: [{message_id, reactions: [{emoji, count, reacted_by_me}]}]}` |
| `PUT /{message_id}/reactions` | `{emoji: string, active: boolean}` | `{message_id, reactions: [{emoji, count, reacted_by_me}]}` |
| `GET /{message_id}/reactions/users` | Required `emoji`; optional `limit` 1–100 (default 50). Legacy UUID order takes `after`; `order=time` takes `cursor` instead | Legacy: `{items: [{user_id, display_name}], next_after: UUID \| null}`. `order=time`: `{items: [{user_id, display_name, reacted_at}], next_after: null, next_cursor: string \| null}` |

PUT sets the desired state rather than blindly toggling: repeating `active: true`
or `active: false` is safe after a lost response or a concurrent identical request.
Only the authenticated user can change their reactions. Body fields beyond
`emoji`/`active` and non-boolean active values are rejected with 422. Emoji must be
one recognized sequence of at most 32 Unicode code points, version 16.0 or below;
standalone components, multiple emoji and ordinary text are rejected. Equivalent
qualified/unqualified forms such as `❤` and `❤️` share the fully qualified key.
Skin tones remain distinct reactions. The backend owns validation and
normalization through the `emoji` package; the frontend shares no backend code.
The backend pins `emoji==2.16.0` so deployments keep the same canonicalization
dataset. A version change needs explicit review of qualified/unqualified aliases
and persisted emoji keys before changing the pin; a dependency update must not
silently split existing reaction counts.

### Volume and admission limits

Each person may keep at most **20 distinct canonical emoji on each message**.
Adding a new emoji at that cap returns HTTP 409 with
`{"detail":{"code":"reaction_limit_reached","limit":20}}`. Existing rows,
including any historical set above 20, are retained. Remove reactions to make
room for new ones. Root messages and replies have independent quotas.

At most **10 new additions per person/message in a sliding 10-second window**
are admitted. HTTP 429 has `detail.code = "reaction_rate_limited"` and an integer
`Retry-After` header in seconds. The browser rolls back its optimistic overlay,
reloads the canonical snapshot, explains the rejection and blocks additions for
that period; removal remains available. Unchanged desired-state retries and
removals consume no admission slots and remain allowed at either limit. Access
and message existence are checked before either quota, using the existing lock
order. Rejected writes change no rows and publish no event; failed transactions
release their reserved slot.

The limiter is thread-safe application state in the single API process. Expired
keys are swept, and process restart resets the short-lived admission window.
Replace it with shared admission state before running multiple workers/replicas.
The row cap persists across restarts. These are per-person/message controls, not
a global channel or aggregate broadcast limit. Throttling additions also bounds
repeated add/remove loops: in one window, changed removals cannot exceed the rows
present initially plus admitted additions. A large historical reaction set can
still produce a finite burst of removals; cleanup is deliberately never blocked.

Snapshots include messages with no reactions and aggregate all requested messages
in a bounded query set. All IDs must belong to the authorized channel. The legacy
people endpoint defaults to user UUID order, with the last returned ID as
`next_after`. Names reflect current profiles. Leaving/removal does not remove a
person's historical reaction. Their reaction still contributes to counts, and their
user ID and current display name remain in **View reactions** for authorized channel
readers. This preserves the message's reaction history. The former member loses
read/react access until they regain the required memberships; appearing in that
historical list grants no access. Public and private channel regressions verify both
the retained name and the former member's rejected requests.

### Time-ordered people pagination

New clients request `GET /{message_id}/reactions/users?emoji=…&order=time`.
The response is `{items: [{user_id, display_name, reacted_at}], next_after: null,
next_cursor: string | null}`. Supply `cursor=next_cursor` for subsequent pages;
the existing limit remains 1–100, default 50. Do not combine `after` with
`order=time`, or `cursor` with the legacy `order=user` (the default); these
combinations return 422. Legacy requests and responses keep their UUID contract.

People are ordered earliest first, breaking equal timestamps by user UUID.
Historical rows have `reacted_at: null`: their original time is unknown, and the
UI explains this. They precede known times, ordered by UUID within that group.
Successful new additions receive a database-generated UTC timestamp; a no-op
retry preserves it, while removing and re-adding receives a new time.

Cursors are versioned base64url JSON containing message ID, canonical emoji,
nullable timestamp and user UUID. Treat them as opaque. Malformed, unsupported
or cross-message/emoji cursors return 422 after access checks. Cursor contents
never authorize access. Pagination does not look up the last reactor, so deleting
that reaction cannot invalidate an otherwise valid cursor. A stable dataset has
no duplicates or skips. This is not a frozen snapshot across requests: concurrent
removal/re-addition may move someone behind the cursor. The browser deduplicates
user IDs and reloads people when reaction invalidations arrive.

Revision `b79e0055c001` expands `a79e0044c001` with nullable `reacted_at` and an
index on `(message_id, emoji, reacted_at ASC NULLS FIRST, user_id)`. It first adds
the column without a default, then sets `clock_timestamp()` for future inserts;
existing rows remain honestly unknown. Keys, counts and RLS are unchanged. Old
apps can omit the new column and continue reading/writing reactions. Application
rollback retains this expanded schema/data; downgrade is only for disposable
tests or a separate maintenance plan. Frontend/backend roll back together. The
UUID pagination contract remains available throughout the rollout.

## Realtime and browser recovery

After a changed transaction commits, the server publishes:

```json
{"type":"message.reactions_updated","payload":{"channel_id":"<uuid>","message_id":"<uuid>"}}
```

No count, profile, viewer-specific flag or browser-supplied identity is broadcast.
The existing manager rechecks session and membership before every delivery.
Clients cannot publish this event. A no-op PUT emits nothing; notification failure
does not undo a committed change.

A conversation-scoped cache is shared by timeline, search results and replies.
Mounted message IDs are deduplicated and fetched in batches of at most 100. Events
invalidate the named snapshot, so repeated or reversed events cannot apply stale
counts. Request generations discard older snapshots. Focus, room acknowledgement
and reconnect reload mounted snapshots; remounting a message also reloads it.
This retains the transport's best-effort delivery/recovery contract.

Writes are serialized per message with an optimistic overlay. An uncertain write
offers **Retry reaction** with the same desired state. Pending/stale requests are
aborted or ignored on channel changes, unmount and access loss, and protected
content is cleared after membership/session revocation. The existing room client
is reused; no additional socket is opened.

Escape closes the picker/people dialog before the replies panel. Native modal
focus containment and trigger restoration keep keyboard navigation usable, and
the selected reaction exposes `aria-pressed` independently of its color.

## Migration and application rollback

Revision `a79e0044c001` follows `4b5e89fafe4a`. It adds only
`message_reactions`, with primary key `(message_id, user_id, emoji)`, cascading
message/user foreign keys and a length constraint. RLS is enabled with no client
policies. No existing table, column, default or HTTP response is changed.
Authorization and mutation use the existing workspace → membership → channel lock
order, serializing reaction writes with membership changes and archive operations.

Legacy apps ignore this additional table and continue using their existing message
and channel contracts. Application rollback leaves the expanded schema and
reaction rows in place. An explicit Alembic downgrade drops reactions and is only
for disposable test data or a separately reviewed maintenance plan.

The migration PR must attach actual source/commit compatibility results on
disposable PostgreSQL 17 for the serving and rollback apps. Public `/release.json`
identifies the serving commit; deployment history alone does not prove the VPS's
retained rollback target. Verify `/opt/qldapm/previous.json` through an authorized
administrator before treating the exact retained-app release gate as satisfied.
Never run migration/rollback tests on Supabase.

Regression coverage includes concurrent and repeated writes, Unicode sequences,
root/reply and announcement access, membership revocation at HTTP/socket delivery,
origin/identity rejection, pagination, notification failure, RLS, uniqueness,
cascades and metadata/migration agreement. The production image/Caddy smoke also
checks add/remove, canonical snapshots and room invalidation using the installed
runtime dependency.
