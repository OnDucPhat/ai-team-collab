# ADR-0003: Role storage and authorization

| | |
|---|---|
| Status | Accepted |
| Date | 2026-10-01 |
| Deciders | Tech Lead (Ôn Đức Phát) |
| Ticket | [SCRUM-41](https://6agents.atlassian.net/browse/SCRUM-41) |
| Related | [ADR-0001](0001-tech-stack.md); [ERD for M1–M3](../architecture/erd-m1-m3.md); Sprint 2 stories [SCRUM-46](https://6agents.atlassian.net/browse/SCRUM-46) through [SCRUM-50](https://6agents.atlassian.net/browse/SCRUM-50) |

## Context

Sprint 2 lets a signed-in user create a workspace, invite teammates, and assign roles. The M1–M3 diagram already draws `workspace_members.role` as `owner`, `admin`, or `member`, and it refuses a separate `workspaces.owner_id`. That drawing does not say where a request is allowed or refused.

[ADR-0001](0001-tech-stack.md) puts every read and write behind FastAPI. The API connects as the table owner. Row level security on `public` has no policies, so the Supabase Data API cannot see the tables, and those policies also do not apply to the API connection. A role check written only as an RLS policy would never run on the path the product uses.

## Decision

A user's authority in a workspace is one column, `workspace_members.role`. The FastAPI process is the only place that reads it to allow or refuse a request.

### Storage

`workspace_members` has a composite primary key `(workspace_id, user_id)` and:

```text
role IN ('owner', 'admin', 'member')
```

That check is part of the revision that creates the table. The set is closed. A lookup table would add a join and no new fact, which is the same reason the ERD keeps `visibility` and invitation `status` as checks. A PostgreSQL enum is not used: a new value would be a type change, and the rest of the schema already uses check constraints.

There is no `workspaces.owner_id`. The owner is the `owner` role. `created_by` and `invited_by` record who created a workspace or sent an invite. They stay after a role change, and they are not consulted by an authorization check.

`channel_members` has no role column. Channel access is membership, and the foreign keys already require that member to belong to the workspace. Public and private visibility stays an M3 rule. This record does not choose who may create a channel.

`invitations` has no role column. Accepting an invite inserts `workspace_members.role = 'member'`. A higher role is a later change on that membership row, not a field on the invite.

Creating a workspace inserts the workspace and the creator's `owner` membership in one transaction.

### Who may do what

Rank is `owner`, then `admin`, then `member`. A route that requires a minimum role allows that role and every role above it.

| Action | Minimum role | Extra rule |
|---|---|---|
| Create a workspace | any signed-in user | Creator becomes `owner` |
| List and open one's workspaces | `member` | |
| Update the workspace name | `admin` | |
| Delete the workspace | `owner` | |
| Invite by email | `admin` | Accepted invite joins as `member` |
| Change another person's role | `owner` | |
| Remove a `member` | `admin` | |
| Remove an `admin` | `owner` | |
| Leave the workspace | `member` | |

A caller who is not a member of the workspace gets **404**. The workspace is not visible to them. A member whose role is below the minimum gets **403**.

The last owner cannot be demoted, removed, or allowed to leave. Another member has to be made `owner` first. Role change, removal, and leave lock the workspace's `workspace_members` rows in the same transaction before counting owners, so two concurrent requests cannot both remove the last owner.

The UI may hide a control the role cannot use. The API still performs the check. The browser never reads `workspace_members` itself.

A WebSocket may join a channel only after the same membership test the REST handlers use: the user is in `channel_members` for that channel. [ADR-0002](0002-websocket.md) already requires the session cookie on the upgrade. This record adds the membership test. It does not add a second role.

Row level security stays enabled with no policies, as on `users`. It blocks the Data API. It is not the product's authorization layer, and Sprint 2 does not add policies that encode `owner`, `admin`, or `member`.

## Alternatives considered

| Option | Why it was not chosen |
|---|---|
| `workspaces.owner_id` plus a boolean admin flag | Two sources for the same fact. The ERD already rejected a second owner column because it drifts from `workspace_members.role`. |
| A `roles` table and a grant table | The set has three values and no per-user exceptions. The join buys nothing the check constraint does not already say. |
| Supabase RLS as the authorization layer | The API connects as table owner, so RLS would not apply to it. Product rules would live on a path the application does not use. |
| Checks only in the React UI | A direct call to the API would skip them. [ADR-0001](0001-tech-stack.md) keeps authorization in one place. |
| A role on `channel_members` | Channels do not have owners in the ERD. Workspace role is the only authority. |

## Consequences

**What this unlocks**

- [SCRUM-46](https://6agents.atlassian.net/browse/SCRUM-46) creates the workspace and the `owner` row together.
- [SCRUM-47](https://6agents.atlassian.net/browse/SCRUM-47) updates a workspace as `admin` and deletes it as `owner`.
- [SCRUM-48](https://6agents.atlassian.net/browse/SCRUM-48) invites as `admin`. Acceptance inserts `member`.
- [SCRUM-49](https://6agents.atlassian.net/browse/SCRUM-49) changes roles as `owner`, and refuses to remove the last owner.
- [SCRUM-50](https://6agents.atlassian.net/browse/SCRUM-50) lets `admin` remove a `member`, lets `owner` remove an `admin`, and lets anyone else leave unless they are the last owner.

**What the team must respect**

- New workspace routes declare a minimum role and use one shared check. They do not reimplement the rank order.
- Acceptance criteria cite this record. A different matrix belongs in a new ADR, not in a story that quietly disagrees.
- [SCRUM-43](https://6agents.atlassian.net/browse/SCRUM-43) copies these rules into the M1–M2 acceptance criteria. It does not invent a fourth role or an invite-time role.
- The revision that creates `workspace_members` includes the role check and `ENABLE ROW LEVEL SECURITY` with no policies, following the `users` revision.

## Confirmation

Sprint 2 workspace stories implement this record. A change to the role set, the rank order, or the place checks run needs a new ADR. This one is not edited in place.
