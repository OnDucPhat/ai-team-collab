# Announcement channels (SCRUM-77, Releases A and B)

The channel type is independent of public/private visibility. `text` is the
default for existing rows, legacy inserts and create requests without `type`.
`announcement` restricts posting to the current workspace Owner/Admin. The
creator and historical message author role grant no authority.

## HTTP contract

Full channel responses, including discovery and channel mutations, add:

- `type`: `text` or `announcement`.
- `can_post`: true only for an active channel, current channel/workspace
  membership and a role permitted to post. Public metadata visibility alone
  does not grant messaging access. `can_manage` remains a separate capability.

`POST /workspaces/{workspace_id}/channels` accepts an optional `type` defaulting
to `text`. **Release B enables announcement creation**: an eligible Owner/Admin
receives 201 and becomes a channel member atomically. A workspace Member receives
403 and a non-workspace member receives 404; denied requests create no channel,
membership or notification. Unknown types return 422. Public/private visibility
is selected independently. The existing Create channel dialog defaults to Text
and Public, with Announcement available only to current Owner/Admin users.
There is no type-conversion endpoint or field on rename/topic/organization.

Both `POST .../messages` and `POST .../messages/{parent_id}/replies` first verify
the session, same origin, current workspace/channel membership and active state.
The shared message transaction then checks announcement posting authority through
the shared `can_manage` workspace-role policy before
idempotency lookup or persistence. An authorized channel Member without an
Owner/Admin role gets 403, including when retrying a previously committed send
after demotion. Missing/inaccessible/archived channels retain their 404 behavior.
Rejection has no message, broadcast or notification side effects. Responses retain
`Cache-Control: no-store`.

Reading history and joining message rooms still depend on membership, not posting
authority. SCRUM-79 implements reaction authorization through that same access
contract, independently of the posting guard. Release B integrates the merged
implementation; public/private announcement regressions exercise Member
add/remove on channels created through B's real API while root/reply sends remain
forbidden. See [emoji reactions](emoji-reactions.md).

## Browser behavior and permission changes

The sidebar and header label announcement channels. Both composers honor the
server's capability, including Enter and retry. A posting 403 locks sending and
refreshes capabilities while preserving readable history, the open thread and
drafts. Read-access/session loss still clears protected content. Drafts remain
local and are discarded on channel/workspace changes as before.

After a workspace role change commits, the server sends `channel.list_changed`
with only `workspace_id` to the affected user's authenticated sockets. Notification
failure does not undo the committed role change. The existing REST refresh on
events, focus and reconnect recovers canonical capabilities. Permission refreshes
temporarily suspend posting; aborted/stale responses cannot restore older
capabilities. Posting denial stays locked until a newer canonical refresh.
Typing signals stop while sending is forbidden.

## Migration and the two-release gate

Revision `4b5e89fafe4a` follows merged head `dc2355470d78`. It adds a non-null
`VARCHAR(12)` with database default `text` and a check for the two allowed values,
matching existing check-constraint conventions. Legacy channel inserts, renames
and archives remain valid. Application rollback never downgrades the database.
An explicit downgrade loses type information and is only for disposable data or
a separately reviewed maintenance plan.

Schema compatibility alone is insufficient: a backend before Release A would
let Members post to an announcement. Therefore:

1. Release A ships schema, enforcement and a frontend that understands existing
   announcement rows, while every API creation path remains closed. Do not seed
   announcement channels in a shared/hosted environment. Disposable tests may
   construct them to verify enforcement. Before A rollout, verify there are no
   announcement rows; the old serving/retained apps can then only encounter text
   channels and legacy inserts continue to default to text.
2. A later Release B enables backend announcement creation and the existing
   Create channel dialog for Owner/Admin, with visibility kept independent.
   Create B's branch from develop only after A merges. Before B is released,
   record sanitized current/previous VPS commit metadata with the Tech Lead and
   prove that the serving app and the exact rollback artifact support enforcement.
   Release B itself adds no migration. Its merged SCRUM-79 dependency adds
   revision `a79e0044c001` after `4b5e89fafe4a`; the combined graph has one head.
3. On disposable PostgreSQL 17, run those exact backend versions against the
   expanded schema. For A, verify legacy text reads/writes and failed announcement
   creation with no data changes. For B, verify B-created announcement data with
   the A rollback artifact: Member root/reply sends get 403, Owner/Admin members
   can send, and Members can read/react once US-4.4 is integrated. Verify both
   frontends too, including the read-only A rollback UI.
   Roll back the complete release bundle: backend image and frontend assets from
   the same commit. A backend-only or frontend-only rollback is unsupported.
4. B must remain draft/blocked until that evidence and US-4.4 integration tests
   exist. When B activates, A (or a later enforcement-capable release) must be its
   retained rollback target. After announcement data exists, never roll back to
   a pre-enforcement image even if its bundle is still installed. Record the
   approved rollback SHA in the release handoff. Backup is not authorization
   compatibility evidence.

Release A's local migration and permission tests establish defaults and behavior;
they do not establish which images are currently retained on the VPS. Obtain that
metadata without sharing credentials and attach actual compatibility results to
the PR before its applicable release gate is considered met. See
[the deployment runbook](vps-deployment.md#activation-and-rollback).

## PR #50 follow-up: integration handoff (2026-11-18)

Develop `be8e933` includes PR #63 (message edit/delete), #62 (mentions), #65
(attachments) and #70 (independent announcement creation capability). The current
single Alembic head is `c86e0066c001`, following
`b80e0045c001` → `c5d83e7f1a20` → `f19a77d2c401` in reverse chronological order.
SCRUM-85 adds no migration and needs no rechaining. Its independent announcement
creation capability follow-up was reviewed and merged separately as PR #70.

The Tech Lead's integration order is **#62 → #65 → #67**; #62 and #65 have now
merged. PR #67 is rebased onto that develop head and preserves their message/UI
contracts. Future unpublished migrations must descend from the latest merged
head and pass one-head, round-trip and compatibility checks on disposable
PostgreSQL; deployed revisions must remain unchanged. ADR 0007 belongs to #65;
the AI operation decision is ADR 0008. Legacy PR #43 is outside this sequence.

Rollback always restores frontend assets and the backend image from the same
complete enforcement-capable bundle. Do not mix commits, downgrade the database
or rewrite deployed revisions. Record current/retained bundle SHAs in the release
handoff; read VPS metadata when needed without exposing credentials.
