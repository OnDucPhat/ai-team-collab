# ERD for M1-M3

Entity diagram for authentication, workspaces, and channels.

![ERD](erd-m1-m3.svg)

## Why this shape

`channel_members` stores `workspace_id` as well as `channel_id` and `user_id`. Two foreign keys make an illegal membership impossible:

- `(workspace_id, user_id)` must exist in `workspace_members`.
- `(channel_id, workspace_id)` must exist in `channels`, so `channels` has a unique key on `(id, workspace_id)`.

There is no `workspaces.owner_id`. The owner is the `owner` role on `workspace_members`, which is what the last-owner rule checks. A second owner column would drift from that role. Where that role is stored, and which requests may change it, is [ADR-0003](../adr/0003-role-authorization.md).

`workspaces.name` is `varchar(100)`. `length(trim(name)) > 0` rejects a name that is empty or only spaces. Deleting a workspace row cascades to `workspace_members`. Who may delete the workspace, and the last-owner rule, stay in [ADR-0003](../adr/0003-role-authorization.md).

`created_by` and `invited_by` point at `users`. They record who created a workspace or channel, and who sent an invite, after a role change. They are columns on the diagram, not extra lines, so the membership lines stay straight.

An invitation address is not a foreign key. The person may not have an account yet. One pending invite is allowed per workspace and email.

Revision `0006` implements the diagram's invitation `token` as a unique SHA-256
`token_hash`, not a plaintext secret. Status is `pending`, `accepted`, or `expired`;
replaced links are expired. Links expire after seven days and acceptance is bound
to the authenticated user's normalized email. Deleting a workspace cascades its
invitations. The pending-email unique index applies only to `status = 'pending'`.

`role`, `visibility`, and invitation `status` are check constraints. The sets are closed, so a lookup table adds a join and no new fact. `archived_at` null means the channel is active. Primary keys are `uuid`.
