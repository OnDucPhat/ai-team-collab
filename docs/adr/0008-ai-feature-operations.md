# ADR-0008: Bounded AI feature operations

- Status: Proposed for SCRUM-85 review
- Date: 2026-11-12
- Related: ADR-0005, SCRUM-68, SCRUM-85, SCRUM-88

## Decision

Keep ADR-0005's provider as a single-attempt, server-only adapter. A shared
operation layer owns retries and admission for user-facing AI features. This
supersedes the initial no-automatic-retry feature policy; smoke remains a single
attempt and the provider choice is unchanged.

An operation makes at most three attempts. Only transport errors, timeouts,
HTTP 429 and HTTP 5xx retry, with 0.5/1 second backoff plus 0-0.25 second jitter.
Credentials, configuration, other HTTP statuses and malformed/incomplete output
never retry. All attempts and waits share AI_TIMEOUT_SECONDS (default 30 seconds,
existing supported range 1-60). Timed-out attempts can still be billable; bounded
retries deliberately trade possible duplicate billing for recovery.

The single API worker allows five provider attempts/minute per authenticated
user and 30/minute process-wide, shared by suggestions and summaries. The
limiter charges immediately before every provider call, including retries.
Local quota exhaustion stops retries. At most two operations run concurrently
globally and one per user. Admission is atomic, never queues, and releases
concurrency on failure or cancellation. Expired keys are pruned as requests
arrive. Restarts clear limits.
Every application startup emits a WARNING with the process ID, process-local
scope, required worker count of one and all quota/concurrency limits. This
is an operational warning, not worker-count detection or enforcement. Multiple
workers require a shared limiter and a new scaling decision.

Each attempt revalidates the session, current workspace/channel membership,
active channel and authorized context using a short database session. The
operation releases database connections before provider I/O and backoff, then
checks access and context again before returning. Suggestions transmit one
selected live text message. Summaries transmit a bounded snapshot of live text
messages in the selected channel and time range, including replies. Both treat
message content as untrusted data. Messages without text and empty summary
ranges are handled before quota or provider I/O.

Logs contain outcome codes, attempts, elapsed time and validated token usage
when available. They contain no prompts, generated content, user identifiers or
credentials. AI remains disabled by default. A generated draft never writes a
task; persistence uses the existing CRUD endpoint after explicit confirmation.

## Consequences

Features get bounded latency/cost and typed failures; UI can recover with manual
entry. This MVP extracts title/description only, following the S4-S5 replan.
Assignee/date/priority inference and persisted message provenance are deferred.
Mocked completions prove plumbing, not model quality. The final AI quality/UAT
gate still requires a representative, human-scored dataset.
