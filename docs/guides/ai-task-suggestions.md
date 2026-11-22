# AI task suggestions (SCRUM-85)

When AI is enabled for your channel, choose **Suggest task** on a text message, reply or search
result. The dialog discloses that this one message is sent to DeepSeek. Review/edit
the title and description, then choose **Create task**. The task appears on the
current channel board with status `todo` and no assignee. Cancel creates nothing.
AI failure or no actionable content leaves an empty form for manual entry.
Uncertain create responses are never automatically retried: check the board
before submitting again.

## HTTP contract

`POST /workspaces/{workspace_id}/channels/{channel_id}/messages/{message_id}/suggest-task`
accepts no body. It uses the existing httpOnly session and same-origin guard.
Current workspace AND channel membership is required, even for a public channel.
Announcement readers can request a draft independently of posting authority.
Direct/group conversations and deleted messages are excluded. A deleted source
returns 404 before admission or provider calls; deletion during an operation
suppresses its result. Deleted placeholders have no Suggest task action, and a
source deletion closes an open draft and aborts its browser request.
Messages without text have no suggestion action and return `422 message_text_required`
before a provider call. A missing message closes the draft and keeps chat visible.

Success is `200`, `Cache-Control: no-store`:

```json
{"suggestion":{"title":"Write the report","description":"Prepare a first draft"},"reason":null}
```

No actionable content returns `{"suggestion":null,"reason":"no_actionable"}`.
Title is nonblank and at most 200 characters; description is nullable and at most
5,000 characters. Unknown fields and malformed output are rejected. Output is
rendered as text. AI has no tools and persists nothing.

Failures: 401 session loss; 403 same-origin failure; 404 unavailable workspace,
channel or message (including nonmembership/archival); 422 unexpected request
body; 429 application/provider rate limit; 504 operation deadline; 502 malformed
or incomplete provider output; 503 disabled, misconfigured or unavailable AI.
Provider failures have `detail.code`, using stable provider error codes.
429 includes `Retry-After: 60`. All endpoint responses use `no-store`.

## Configuration and verification

Use existing backend-only settings: `AI_ENABLED=false` by default,
`DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`, `AI_MAX_OUTPUT_TOKENS` and
`AI_TIMEOUT_SECONDS`. Configure real values only on the server. Smoke stays
single-attempt; its live mode makes a billable synthetic request. CI and suggestion
regressions use mocks and disposable PostgreSQL, never Supabase. See ADR-0008
for retry/admission limits and the process-local limiter startup warning. The
provider attempt quota is shared with [channel summaries](channel-summaries.md).

This feature adds no migration or task schema change. Application rollback uses
a complete matched frontend/backend bundle and leaves the database alone.
Suggestions are ephemeral and discarded on access loss or navigation.
