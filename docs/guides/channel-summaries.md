# Channel summaries (SCRUM-88)

Open a joined channel, choose **Summarize channel** above chat, select the last
24 hours, 3 days or 7 days, and choose **Generate summary**. The dialog discloses
that DeepSeek receives the selected channel text. The result contains decisions
made, open tasks and unanswered questions in the conversation's language.
If the dialog says the summary covers part of the range, the input budget
omitted older content. Closing the dialog clears the summary. The feature makes
no database writes and adds no migration.

## HTTP contract

`GET /workspaces/{workspace_id}/channels/{channel_id}/ai-capabilities` returns
`{"enabled":true}` when the server has valid enabled AI settings. The client
shows AI actions only after a positive response.

`POST /workspaces/{workspace_id}/channels/{channel_id}/summarize` accepts
`{"range":"24h"}`, `{"range":"3d"}` or `{"range":"7d"}` and uses the session
cookie and same-origin guard. Both routes require workspace and active channel
membership and return `Cache-Control: no-store`. Members of announcement
channels can summarize independently of posting permission. DM and group DM
IDs return 404.

The range ends at the request's UTC timestamp. The API selects up to the newest
200 live text messages, including replies, then fits them into the provider's
serialized input budget. It sends the selected text in chronological order and
sets `partial` when older messages or text are omitted. An empty range returns
`{"summary":null,"partial":false,"reason":"no_messages"}` without a provider call.

A successful result has `reason: null` and a `summary` object with `decisions`,
`open_tasks`, and `unanswered_questions` arrays. Each array contains up to eight
plain-text items of up to 300 characters. The API returns `409 context_changed`
if the selected source changes during generation and rechecks channel access
before each attempt and before returning. `429` includes `Retry-After: 60`, a
deadline returns `504`, invalid provider output returns `502`, and provider
unavailability returns `503`. Users can retry after a recoverable error.

## Operations and QC

Use the existing backend-only AI settings and the shared provider attempt quota
described in [ADR-0008](../adr/0008-ai-feature-operations.md). CI uses mock
responses and disposable PostgreSQL. Staging QC can use the SCRUM-114 checklist
with synthetic conversations. Live quality evaluation remains part of SCRUM-120.
