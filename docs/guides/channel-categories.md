# Channel categories (SCRUM-59)

Categories and channel sort priorities are shared workspace metadata. Only a
current Owner/Admin who can see the channel may organize it. `created_by` grants
no authority. Private-channel membership is required even for an Owner/Admin.

## HTTP contract

`PATCH /workspaces/{workspace_id}/channels/{channel_id}/organization` accepts:

```json
{"category": "Projects", "sort": 2}
```

Both fields are required; extra fields are rejected. Category is trimmed plain
text of at most 100 Unicode code points. Blank or null clears it; control
characters are rejected before trimming. Sort is a strict integer from 0 through
2147483647. Smaller values come first and duplicate values are allowed. An invalid
request returns 422 without changing either field.

The response is the normal channel response, including `category` and `sort`.
Create and rename request bodies are unchanged. New and legacy-created channels
default to null category and sort 0. Discovery also returns these fields but keeps
its existing public-channel search and ordering contract.

Writes require the authenticated session and same-origin check, reuse the existing
workspace/membership/channel lock order, and return `Cache-Control: no-store`.
An inaccessible or unknown target returns 404, a visible target with insufficient
role returns 403, and an archived target returns 409. Rejection changes no data.

## Sidebar and updates

The channel list filters current visibility and archived state before grouping or
ordering. Categories match by exact trimmed name, including case. Category order
is Python `casefold()` followed by the original label, with Uncategorized last.
Within a category, order is sort ascending, then creation time and ID descending.
Sort values are independent priorities, not globally assigned channel positions.
There is no category directory, empty private-only group, or global channel count.

The selected channel's Channel actions menu opens Organize channel, which edits
category and sort together alongside the existing topic and Members actions.
Category headings are keyboard-operable disclosure buttons. Collapsing a group
keeps the selected channel visible in the sidebar and its conversation open;
only its peers are hidden. Changing the selection shows the new channel even
when its category is collapsed. Channels removed from the authoritative list
remain hidden regardless of the selection or saved collapse state.

Collapse state survives data refresh, reconnect and navigation, including leaving
the channels page and switching away from a workspace and back. Each workspace
has an independent state, including Uncategorized. This state lives in app memory
and resets on page reload; it is not persisted to browser storage or the backend.
Workspace links in the switcher and directory use client-side navigation so
switching workspaces does not reload the app and discard this state.

Successful writes reuse the server-owned `channel.list_changed` invalidation after
commit. Every recipient's session and channel visibility are checked again. A
notification outage does not turn a committed write into a failed request.
Reconnect, focus and manual refresh recover the authoritative projection. Stale
organization responses after channel/workspace change or access loss are ignored;
uncertain writes are reconciled by refreshing before another attempt.

## Schema compatibility

Revision `dc2355470d78` follows the merged topic revision `0010`. The expansion
adds only nullable `category` and non-null `sort` with database
default 0 and a nonnegative check. Legacy inserts omit both columns successfully;
legacy rename/archive writes preserve them. Application rollback retains the
expanded schema; it never automatically downgrades the database. See the
[VPS migration compatibility requirements](vps-deployment.md#activation-and-rollback).

Category CRUD, category ordering, drag-and-drop and synchronized collapse
preferences are outside this contract.
