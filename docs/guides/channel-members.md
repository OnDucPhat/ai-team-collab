# Channel member management

Open **Members** in a channel header’s **Channel actions** menu. The panel shows
profile photos (or initials), names, join dates and current workspace role badges.
ADR-0003 applies: only workspace owners/admins manage membership. Channel creators
have no additional rights. A role never bypasses private-channel membership.

Managers use the **Add member** combobox to search workspace members who are not
already in the channel. Arrow Up/Down and Home/End choose an option; Enter adds it;
Escape closes suggestions, and Tab moves to the next control. Native modal dialogs
contain focus and restore it on cancel/close. Remove controls exclude the viewer;
self-removal uses **Leave channel**. Both removal and leave require confirmation.
The last member of a private channel cannot leave: doing so would leave it with no
members and no way back in, so the request is refused (409) and the UI explains a
manager can archive it instead. Exception: the Admin or Owner who created the
channel is its owner — leaving deletes the channel for everyone (all messages and
members are removed) after a deletion confirmation. The channel/history is retained
for normal leaves, and private self-join stays forbidden.

The joined-channel sidebar omits non-memberships. **Browse public channels** keeps
public discovery/join available separately. A removed user’s open conversation
shows **Channel unavailable**, even for a public channel; deliberately browsing a
public channel lets them join again. A private channel never appears to a
non-member. Adding a member enables normal message REST access immediately.

## HTTP and live delivery

All requests use the existing session cookie and backend HTTP API:

- `GET /workspaces/{workspace_id}/channels/{channel_id}/members` returns
  `{channel, current_user_id, members}`. Each member has `user_id`, `display_name`,
  `joined_at`, current workspace `role` (`owner`, `admin`, `member`) and nullable
  `avatar_url`. Add/join return the same member projection.
- `GET /workspaces/{workspace_id}/members` supplies picker candidates. The app layer
  composes this workspace API with the channel feature.
- `POST .../channels/{channel_id}/members` accepts `{user_id}`; only a current
  owner/admin can add a current workspace member. Cross-workspace targets return
  404, duplicate adds return 409, and regular members receive 403 without writes.
- `DELETE .../channels/{channel_id}/members/{user_id}` removes another member;
  `DELETE .../channels/{channel_id}/members/me` leaves (204), except the last
  non-creator member of a private channel, which is refused with 409. The
  Admin/Owner who created the channel can always leave: doing so deletes the channel
  and all its members (204).

Committed membership writes invalidate the affected user’s sidebars on every
valid session, including when removed from a private channel. Other authorized
viewers refresh the member panel too. Removed/leaving users lose every socket room
before notifications yield. Events contain no member list; clients reload canonical
REST data. Failures in notification delivery do not undo committed writes. Focus
and reconnect refresh state. The UI reconciles uncertain writes before another
attempt and discards responses from closed dialogs/workspaces.

No migration, credentials, dependency, startup-command or deployment-receiver
change is required. The additional response fields are compatible with older
clients; application rollback retains the same schema.

## Verification

Use the standard checks in AGENTS.md. Channel/backend socket regressions cover
role checks, workspace isolation, current roles/photos, committed notification
ordering, last-private-member leave, notification failures, and room revocation
across tabs. Frontend tests cover keyboard selection, filtering, confirmation,
permission changes, uncertain responses, unmount cancellation and live membership
changes. Check the panel and confirmations at 1440, 1024, 768 and 390 pixels in
both color schemes using a disposable local database.
