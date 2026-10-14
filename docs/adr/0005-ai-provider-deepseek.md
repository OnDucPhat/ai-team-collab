# ADR-0005: DeepSeek for AI provider integration

- Status: Provider selected by the Tech Lead; implementation pending PR review
- Date: 2026-10-11
- Decider: Ôn Đức Phát (Tech Lead), explicit provider selection
- Ticket: [SCRUM-68](https://6agents.atlassian.net/browse/SCRUM-68)

## Context

M6 needs a provider foundation before conversation summaries and task suggestions
can be implemented. The Tech Lead selected DeepSeek because the team already has
access. This replaces the initial Gemini/Claude proposal, without making claims
about comparative quality. Channel and message contracts remain separate work.

## Decision

FastAPI owns a text-provider adapter using the existing async httpx dependency.
It calls DeepSeek's HTTPS Chat Completions API. The default model is
`deepseek-flash`; `deepseek-v4-pro` is selectable through server configuration.
Thinking is explicitly disabled for this initial text interface. These values
follow the [DeepSeek API contract](https://api-docs.deepseek.com/api/create-chat-completion/)
checked on 2026-10-11; model names should be verified again before migration.

AI is disabled by default. Credentials exist only in the backend environment.
Settings are read when constructing an AI operation, so absent or invalid AI
configuration does not block existing authentication or workspace routes.

The adapter accepts at most 16,000 characters of combined system/user input.
Output defaults to 1,024 tokens, configurable from 1 to 4,096. An overall deadline
defaults to 30 seconds, configurable from 1 to 60. Responses are bounded to
128 KiB and incomplete, filtered, or malformed results fail explicitly.
No automatic retry is performed: a failed or timed-out completion may already
have consumed credit. A future feature controls any user-visible retry.

The endpoint is fixed, redirects and environment proxies are disabled, and errors
expose only stable codes. Keys, prompts, response bodies and reasoning content
are not logged by this adapter. Results expose text, reported model and optional
validated token usage, with no tool execution or persistence.

## Integration boundary

This foundation adds no public AI endpoint, database read or frontend feature.
An adapter is not an authorization boundary. Future routes must authenticate,
check channel access, bound the authorized context and handle AI errors before
calling it. Task creation remains an explicit user confirmation after a suggestion.
The HTTP contracts, permission rules and quality acceptance tests belong to those
feature stories. Deployment is deferred by the team and is outside this change.

## Verification

CI uses an injected mock transport for success, failure, configuration and timeout
cases. The smoke command defaults to a deterministic mock. Its explicit live mode
sends one fixed synthetic prompt and reports model/usage without printing the
key or generated content. A connectivity result does not establish summary or
task-suggestion quality; those require a representative evaluation later.

## Alternatives

An SDK would add a dependency for one endpoint; httpx already provides async
requests and test transports. A public generic completion endpoint would introduce
authorization and billing exposure before the channel contract is ready. A second
provider implementation is deferred until there is a concrete integration need.
