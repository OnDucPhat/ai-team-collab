# Send password reset emails to real inboxes

The backend already supports SMTP. Mailpit captures local test messages; to send
real emails, configure a transactional email provider on the backend. No frontend
key, provider SDK, or Supabase Auth setup is needed.

## 1. Prepare your email provider

Use your provider's SMTP hostname, port, credentials, and authorized sender.
This guide uses Resend as one example; other SMTP providers work with the same
settings.

For Resend:

1. Add a domain you own in the provider dashboard and add its required DNS
   records. Wait for verification before sending. Choose a sender on that domain,
   for example `accounts@mail.your-domain.com` if `mail.your-domain.com` is verified.
   Follow [Resend's domain instructions](https://resend.com/docs/dashboard/domains/introduction).
2. Create an API key for this app with sending access, optionally restricted to
   that domain. Keep the key in your server's secret settings. See
   [API key management](https://resend.com/docs/dashboard/api-keys/introduction).
3. Use the [official SMTP settings](https://resend.com/docs/send-with-smtp):
   `smtp.resend.com`, username `resend`, and the API key as the password.
   Port 465 uses implicit TLS; port 587 uses STARTTLS.
4. Keep click tracking disabled for password recovery emails so the provider
   does not rewrite the reset link or its token fragment.

## 2. Configure the backend

Set the following in your deployment platform's backend environment/secret
settings. Replace every placeholder with your own values:

```dotenv
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_SECURITY=tls
SMTP_USERNAME=resend
SMTP_PASSWORD=replace_with_your_provider_api_key
SMTP_FROM=accounts@mail.your-domain.com
FRONTEND_URL=https://app.your-domain.com
SESSION_COOKIE_SECURE=true
```

For port 587, use `SMTP_SECURITY=starttls`. Never use `none` with a real provider.
`FRONTEND_URL` is the public frontend origin, without a path, query, or fragment.
The sender must be an email address, without a display-name prefix.

Keep these alongside the existing `DATABASE_URL` and `SESSION_SECRET`. Never
put real credentials in `.env.example`, Git, a `VITE_*` variable, or a PR.

### Backend running directly on the host

For local testing, put these values in the gitignored `backend/.env`, together
with your existing database and session settings. Use
`FRONTEND_URL=http://localhost:5173` and `SESSION_COOKIE_SECURE=false` for local
HTTP only. From `backend/`, with its Python environment active:

```bash
alembic upgrade head
python -m uvicorn app.main:app --env-file .env --host 127.0.0.1 --port 8000
```

For deployment, apply migrations and restart the API using its existing service
command after updating the server environment. Production uses HTTPS and secure
cookies. The reverse proxy must preserve the public Host/scheme and route
`/auth/*` to the API, with the recovery screens served by the SPA.

### Existing local Docker stack

The default Compose file explicitly points at Mailpit; editing `backend/.env`
alone will not change a running Compose backend.

At the repository root, create `.env.smtp` containing the settings above. For
local testing, change the frontend URL and cookie flag as described above. Then
create `.env.smtp.override.yml` with:

```yaml
services:
  backend:
    environment:
      SMTP_HOST: ${SMTP_HOST:?Set SMTP_HOST}
      SMTP_PORT: ${SMTP_PORT:?Set SMTP_PORT}
      SMTP_SECURITY: ${SMTP_SECURITY:?Set SMTP_SECURITY}
      SMTP_USERNAME: ${SMTP_USERNAME:-}
      SMTP_PASSWORD: ${SMTP_PASSWORD:-}
      SMTP_FROM: ${SMTP_FROM:?Set SMTP_FROM}
      FRONTEND_URL: ${FRONTEND_URL:?Set FRONTEND_URL}
      SESSION_COOKIE_SECURE: ${SESSION_COOKIE_SECURE:-true}
    # Use the built image without development file mounts.
    volumes: !reset []
```

Both files are ignored by the existing `.env.*` Git rule. After building/starting
the local stack, recreate only the backend with this override:

```bash
docker compose --env-file .env.smtp -f docker-compose.yml -f .env.smtp.override.yml up -d --no-build --no-deps --force-recreate backend
```

The database and frontend keep running. Real messages go to the recipient's
inbox and will not appear in Mailpit. To restore local capture, recreate the
backend from the default Compose configuration:

```bash
docker compose up -d --no-build --no-deps --force-recreate backend
```

This restores development file mounts too; Docker Desktop must have access to
the checkout for them to work.

## 3. Verify delivery

1. Register an account using a real inbox you control in the database used by
   this backend. The local Compose database is separate from Supabase and may
   initially have no accounts.
2. Open `/forgot-password` and request a link using that exact email. A generic
   confirmation is expected for every address; unknown accounts receive no mail.
3. Check the inbox, spam folder, and provider delivery dashboard. Open the email
   and verify the link starts with your configured frontend origin.
4. Set a valid new password and sign in. Confirm the old password and previously
   active sessions stop working. Reusing the link must fail; newer requests
   replace older links, and links expire after 30 minutes.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Accepted request, no email | Account exists in this backend's database; provider sender/domain is verified; inbox/spam and provider delivery status |
| HTTP 503 | Required settings, paired username/password, valid sender, frontend origin, security mode, and port |
| `Password reset email delivery failed.` in API logs | Provider credentials, permitted outbound SMTP port, TLS mode, provider limits or rejection; app logs intentionally omit sensitive provider replies |
| Link opens the wrong site | `FRONTEND_URL`, then restart/recreate the backend and request a new link |
| HTTP 403 | Browser Origin matches the API's public Host/scheme through the reverse proxy |
| HTTP 429 | Wait for `Retry-After`; attempts are limited for 15 minutes |

HTTP 202 confirms request acceptance, not delivery. Sending happens in an
in-process background task with a 10-second SMTP timeout. There is no durable
queue or automatic retry; restart interruptions or provider failures require a
new request. Test delivery with the actual provider before deploying.
