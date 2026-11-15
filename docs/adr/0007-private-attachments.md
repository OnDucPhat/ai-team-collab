# ADR 0007: Cloudinary authenticated message attachments

- Status: Accepted implementation choice for SCRUM-86; merge pending review
- Date: 2026-11-08

Use the existing backend Cloudinary credentials with signed REST calls, but store
message assets as `authenticated`, independently of public profile avatars.
Documents use raw resources; original images and separate metadata-free static
WebP previews use image resources. IDs are random in `ai-team-collab/attachments/`.

All uploads, preview reads and downloads go through the backend. Reuse current
workspace/channel membership and announcement posting authority. Never return a
Cloudinary delivery URL to the browser. The backend fetches the asset into a
bounded buffer and checks authority again before sending any bytes, so revocation
during a provider request denies delivery. Bytes already downloaded cannot be
revoked. `Cache-Control: no-store`, `nosniff` and safe Content-Disposition apply.

A durable database row is committed BEFORE calling Cloudinary, which records all
potential original/preview IDs even if an upload times out or the process dies.
Claiming ready uploads happens atomically with message persistence. Attachment
references use SET NULL on parent deletion; cleanup can still find the provider
asset after cascade deletion. Background cleanup never touches referenced files.

The provider and database have no shared transaction. An uncertain upload stays
pending for 24 hours, then bounded cleanup retries idempotent provider deletion.
This favors safe recovery over immediate reclaim of quota. Expired drafts require
re-selection. Run the documented cleanup command regularly and monitor failures.

Public avatar URLs and signed browser URLs were considered. Public delivery does
not meet channel privacy; signed browser links remain shareable. Backend delivery
costs server bandwidth and memory but lets the existing permission model govern
file access. No CDN URL is exposed.

One file operation at a time per API process is an intentional memory bound, not
an accident of the code. An upload holds a 10 MB body, its decoded image (up to 16
megapixels, about 64 MB as RGBA) and the WebP preview at once; a download holds
one 10 MB buffer until its body is sent. A pool of 2 or 3 would leave too little
of the 384 MiB container for the app itself. Expected concurrency is a small team
of tens of members in one workspace: a 10 MB transfer on a 20 Mbit/s link holds
the slot for about 4 seconds, and other file requests get 429. The browser retries
a 429 three times over 3.5 seconds before it shows Retry. Revisit this limit when
uploads spool to disk instead of memory, or when the API gets more memory.

Cloudinary PDF/ZIP delivery must be enabled. The owner supplied a screenshot of
the enabled setting. Live authenticated image/document delivery still requires a
staging smoke check. No paid service, token-auth CDN add-on or antivirus is assumed.
