# File attachments (SCRUM-86)

In a channel or reply composer, select up to five files, wait for `ready`, and send
with optional text. A failed upload stays selected with a Remove control. Retry
appears only when a new attempt can succeed: the client hides it after 409, 413,
422 and 502, and retries a busy 429 three times by itself before it shows Retry.
Retrying an uncertain message send retains its client_request_id and attachment
order, preventing duplicate messages. Changing the payload starts a new send.
Switching channel/thread abandons the old local draft and ignores late responses.
The client also sends a best-effort DELETE for each ready draft file when the
composer closes, so abandoned files do not hold the pending quota.

## Limits and file handling

- 10,000,000 bytes per file (decimal 10 MB), five distinct attachments per send.
- JPG/JPEG, PNG, WebP: actual decoded image format must match, at most 16 million
  pixels. JPG/JPEG also accepts multi-picture JPEG (MPO), which phones save.
  Original bytes remain intact; static preview is normalized to WebP, at most
  960×960, and turned upright from the EXIF orientation. Preview does not preserve
  animation or other source metadata.
- PDF: signature and EOF marker checked; download only.
- DOC/XLS: OLE compound-file signature checked; download only. This identifies the
  container family and does not prove the document is safe to open.
- DOCX/XLSX: ZIP central directory must contain the expected document and content
  type entries; macro-project containers are rejected. Archive is not extracted.
- ZIP: valid bounded central directory, at most 1000 entries and 100 MB declared
  expanded size; no parent/absolute paths. Archives are never extracted server-side.
- No HTML, SVG, executables, audio/video, content search, or antivirus scanning.
  Signature checks are NOT a malware scan; open downloads only in trusted software.
- At most 20 live unclaimed uploads per user: `uploading` or `ready` rows that
  have not expired. Expired and `deleting` rows do not count.
- One concurrent file operation per backend process bounds memory; 429 means wait
  and retry. A download or preview keeps the slot until its body is sent, with a
  60-second send deadline. Keep one API worker.

## HTTP contract

All paths start with
`/workspaces/{workspace_id}/channels/{channel_id}/messages`.

| Method/path | Body/result |
| --- | --- |
| POST `/attachments` | multipart `file`, UUID `upload_request_id`; 201 metadata |
| DELETE `/attachments/{id}` | Remove own unclaimed draft; 204; pending upload may return 409 |
| GET `/attachments/{id}/download` | Authorized original bytes with safe download filename |
| GET `/attachments/{id}/preview` | Authorized normalized WebP or 404 |
| POST `` or `/{parent_id}/replies` | Existing content/client_request_id plus optional `attachment_ids` |

Metadata is `{id,filename,size,content_type,has_preview}`. History, reply, context,
search and realtime message snapshots add `attachments: []`. Existing clients may
omit attachment_ids. Empty/blank content requires at least one file. The server
locks workspace/channel before claiming file rows, verifies same author/channel,
ready status and 24h expiry, and records display order. A duplicate request ID with
a changed text/thread/attachment order is 409. Claimed uploads cannot be reused.

Edit (SCRUM-83) changes only the text; it never adds or removes files. An edit
may leave the text blank only when the message has files; a text-only message
still needs nonblank text (422). Edit responses and `message.updated` events
include the files. Delete erases the text and, in the same transaction, moves the
message's files to `deleting`, so cleanup removes them from the provider. The
deleted placeholder lists no files, and download/preview of those files is 404.
Files of a message that the previous release deleted stay `attached`, but the
server hides them the same way and cleanup also picks them up.

Upload/download require current membership even for public channels. Upload/claim
also require posting authority. Archived channels are unavailable. Drafts are
visible only to the uploader; committed files inherit message visibility. A missing
or inaccessible attachment ID is 404 on download, preview and DELETE. On a send,
any attachment ID that is missing, foreign, claimed or expired is 409 with one
message for every case, so a client can tell a stale file from a lost channel
(404) and cannot probe other drafts. Mutations require the normal Origin header.
Upload validates actual streamed request size as well as file size; no reliance on
Content-Length. The endpoint bounds multipart input to 10 MB plus 64 KiB overhead.
Provider requests have fixed HTTPS destinations, timeouts and bounded downloads;
no browser-provided URL is fetched. Provider credentials/URLs never enter responses.

## Configuration and recovery

Use existing server-only CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and
CLOUDINARY_API_SECRET. Enable Cloudinary Security → Allow delivery of PDF and ZIP
files. Avatars still use their existing public flow. No new proxy prefix is needed:
Vite and Caddy already forward /workspaces and its subpaths. Verify request-size
limits through the deployed proxy with a 10 MB fixture before enabling users.
Request-body reception has a 30-second deadline, after which the operation slot is
released with 408. Image previews are fetched through a shared sequential browser
queue when near the viewport; failures expose a Retry preview control.

From backend/, using the server's normal database environment:

```bash
python -m app.features.messages.attachment_cleanup
python -m app.features.messages.attachment_cleanup --apply --limit 100
```

The default is a bounded dry-run count. Schedule `--apply --limit 100` hourly in
the server's service/cron runner, with the same credentials and restricted log
permissions. This patch does not install a root-owned schedule or change the live
server. Candidates are expired unclaimed uploads, interrupted deletions and
attached rows whose channel/message/owner no longer exists. The database marks
candidates deleting before provider calls, so they cannot be claimed concurrently.
Failures retain the cleanup reference and retry next run; logs contain only asset
UUIDs and the error type. The command exits 1 when it defers a deletion, so the
scheduler can alert. Provider upload, download and delete failures log the action,
the error type and the provider HTTP status, never the response body. Uncertain delete commits are safe to repeat because provider deletion is
idempotent. Never delete rows manually before provider cleanup succeeds.

No provider-wide scanning is needed for the normal crash path: precommitting the
upload record and retaining SET NULL references covers every asset this feature
can create. If operators manually remove metadata or restore a database backup,
compare Cloudinary's authenticated image/raw assets under this exact namespace
against `message_attachments.public_id` and corresponding `_preview` IDs, observing
a 24h grace period. Never remove another feature namespace or a referenced asset.

## Migration / rollback

`c86e0066c001` follows `c5d83e7f1a20` (SCRUM-83 message edit/delete), creates
RLS-enabled attachment metadata and replaces `ck_messages_content_state`: a live
message may now have empty text (0 to 5000 characters) for a file-only send, and a
deleted message must still have empty text. Recheck the actual head at
integration. Existing columns and text writes remain valid. Old code ignores
attachment metadata; file-only messages appear empty in the older UI, so files
will not be usable until the new app is restored. Data/provider objects remain.
Application rollback keeps this expanded schema; do not automatically downgrade.
Explicit schema downgrade restores the SCRUM-83 rule (nonblank live text). It
refuses while file-only messages exist; it must not delete or rewrite those
messages to make downgrade succeed.

Required before merge/deploy: PostgreSQL 17 migration/metadata tests, old serving
and retained app reads/writes on expanded schema, proxy upload/download smoke,
and live Cloudinary roundtrip with synthetic image/PDF/ZIP in a test channel.
Those require environment access and are not implied by portable SQLite tests.
