# ADR 0004: Cloudinary for profile avatars

- Status: Proposed; Cloudinary selected by the requester, pending owner approval of public delivery
- Date: 2026-10-03

## Decision

Use Cloudinary for profile avatars, following the SCRUM-26 spike recommendation
and the requester's selection. FastAPI receives files, validates actual image bytes,
normalizes static JPEG/PNG/WebP to a metadata-free 512×512 WebP, and uploads using
server-side credentials. The frontend never receives storage credentials.

This avatar flow handles files up to 2 MiB and images up to 4096 pixels per side.
It uses signed REST calls with SHA-256, bounded network timeouts and unique public
IDs under `ai-team-collab/avatars/<random-id>`, with overwrite disabled.
See [Cloudinary authentication signatures](https://cloudinary.com/documentation/authentication_signatures)
and [Upload API](https://cloudinary.com/documentation/image_upload_api_reference).

`users.avatar_url` remains the public profile field. A separate `user_avatars`
table stores the asset's public ID for cleanup. RLS denies direct client access;
the server database role performs the operations, consistent with existing tables.
Uploads finish before locking the user row; URL and ownership are then updated
in a short serialized database transaction, followed by cleanup of the prior asset.
Provider failures log only the operation, HTTP status and exception class. Delivery
URLs must use HTTPS on `res.cloudinary.com`. Removal clears the database reference
even if storage is unavailable, logging the public ID for later reconciliation.
After a commit error, a fresh database
transaction locks the user and verifies that the new asset is unreferenced before
deleting it. A lost commit acknowledgement may still mean the database saved the
new asset; if verification is unavailable, cleanup is deferred for reconciliation.
Provider cleanup failures are logged without reporting a committed database
change as failed.

## Consequences

Avatar delivery URLs are public. Normalization removes source metadata; the
provider stores only the normalized image. This decision does not select an
attachment upload flow.

Database and provider operations cannot share an atomic transaction. Network
failure or process termination can leave an unreferenced asset. Operators inspect
cleanup logs, compare candidate public IDs with `user_avatars.public_id`, and use
Cloudinary's destroy API or Media Library to delete only unreferenced assets in
this feature namespace, invalidating delivery caches. Never delete a referenced
asset or assets outside the namespace. Account deletion cascades ownership rows;
provider cleanup for account deletion belongs to the future account-deletion flow.
