# VPS staging deployment (SCRUM-74)

Public origin: https://qldapm-aiteamcollab.duckdns.org

Frontend and FastAPI run on the Ubuntu 24.04 VPS. Supabase PostgreSQL remains the
database; use the session pooler on port 5432 with sslmode=require. Do not run the
development docker-compose.yml in production: it starts reload/dev servers and a
throwaway PostgreSQL database.

## Delivery

The CI workflow runs frontend checks, backend tests against disposable PostgreSQL,
the development image build, receiver regressions, and a production image/proxy
smoke test. Build assets and the backend image on GitHub, then upload a release
bundle identified by its full source commit. Never build on the 1 CPU / 1 GB VPS.

After a push to develop, all required jobs must succeed before deployment. PR,
fork and main events never deploy. The deploy job checks that the packaged commit
is still develop HEAD immediately before upload, uses the staging environment and
serializes deployments. Stale runs fail rather than replacing a newer release.

Manual bootstrap/redeployment uses the CI workflow's deploy_develop=true input.
Every application checkout in a manual run is pinned to the develop commit
resolved once by the detect job. The bootstrap workflow definition can run from
the setup branch before merge, but its application source is always develop,
never PR application code. After merge, select develop when dispatching.

The old GitHub Pages workflow is removed. Render is not used.

## VPS bootstrap

Keep deployment/provision.sh and configure_firewall.py together and run the
provision script as root on a fresh Ubuntu VPS. A read-only preflight checks the
running SSH listeners and current connection before any provisioning changes.
It installs official Docker and Caddy packages, a 2 GiB swap file, and firewall
rules for every confirmed SSH port and HTTP/HTTPS. Before enabling UFW it checks
SSH again and installs all allow rules; an unknown listener, disconnected current
port or failed allow rule stops provisioning before enable. A fresh port-22 VPS
keeps port 22; the current project VPS keeps port 24700. This script does not
change sshd ports. Set VPS_PORT to the server's actual port and verify a second
SSH connection before deliberately closing an old port.

Caddy runs through
systemd; the API container restarts unless stopped. Backend ports 8111/8112 bind
only to 127.0.0.1. The public API is accessible through Caddy, which preserves Host,
overwrites forwarded scheme/client headers and supports WebSockets.

Install deployment/receive.py as /usr/local/sbin/qldapm-receive, owned by root
and mode 0755. Reinstall it from reviewed source when receiver behavior changes;
application bundles cannot replace the root-owned receiver.

Create /opt/qldapm/config.json containing only the public domain:

```json
{"domain":"qldapm-aiteamcollab.duckdns.org"}
```

Create root-owned /opt/qldapm/secrets/backend.env and backup.env, mode 0600,
and keep /opt/qldapm/secrets and /opt/qldapm/backups mode 0700.

backend.env contains DATABASE_URL, a generated SESSION_SECRET of at least 32
random bytes, SESSION_COOKIE_SECURE=true, RATE_LIMIT_TRUST_CLIENT_IP=true and
FRONTEND_URL=https://qldapm-aiteamcollab.duckdns.org. Add real SMTP, Cloudinary
and AI settings only when configured; see backend/.env.example. Never use its
placeholders. Preserve SESSION_SECRET across deploys and restarts.

backup.env contains PGHOST, PGPORT=5432, PGUSER, PGPASSWORD, PGDATABASE=postgres
and PGSSLMODE=require for the same Supabase database. The PostgreSQL 17 client
backs up the public schema/data before migration. Do not put credentials in
command arguments, GitHub workflow YAML, frontend variables or Jira.

## Deployment SSH key

Use a dedicated qldapm-deploy account outside the docker group. Its authorized
key has OpenSSH restrict plus this forced command:

```text
command="sudo -n /usr/local/sbin/qldapm-receive \"$SSH_ORIGINAL_COMMAND\""
```

The root-owned sudoers entry permits only the receiver:

```text
qldapm-deploy ALL=(root) NOPASSWD: /usr/local/sbin/qldapm-receive *
```

Validate it with visudo. The receiver accepts only deploy/rollback plus a full
40-character lowercase commit SHA. It rejects shell commands, path traversal,
duplicate archive entries, symlinks, hardlinks, oversized bundles and mismatched
release metadata. Docker images still contain executable application code:
protect develop and access to manual workflow dispatch and deployment secrets.

GitHub staging environment secrets: VPS_HOST, VPS_PORT, VPS_USER, VPS_SSH_KEY and
VPS_KNOWN_HOSTS. Pin the SSH host key observed during administrator bootstrap.
Do not use ssh-keyscan on each run or disable host-key verification. Database,
session and optional service secrets remain on the VPS, outside GitHub artifacts.
The workflow normalizes Windows CRLF line endings and validates private-key
format without printing key material before connecting.

The staging environment permits only develop. During initial verification, the
setup branch is allowed temporarily for the manual bootstrap; remove that rule
after the first successful deployment. Other branches cannot access these secrets.

## Activation and rollback

Announcement channels require a two-release authorization gate; follow
[the announcement rollout](announcement-channels.md#migration-and-the-two-release-gate).
Do not enable creation until the exact rollback app enforces posting restrictions.
Once announcement rows exist, a pre-enforcement backend is not an eligible
application rollback target.
For SCRUM-77, rollback must switch both frontend assets and backend image from
the same release commit, using the receiver's complete release bundle. Do not
roll back either application component independently.

Every automatically deployed Alembic migration must support the app that is
still serving during migration and the previous retained app that can be rolled
back afterward. Each migration PR must state how reads/writes from those versions
remain valid and include compatibility test evidence on a disposable database.
Use expand/contract: add optional/defaulted fields first, deploy consumers, and
remove old fields only in a later separately planned release after the rollback
window closes. Renames, drops, new mandatory fields without defaults and tighter
constraints can break an old app; incompatible changes are excluded from this
automatic pipeline and require a reviewed maintenance/recovery plan. A successful
backup or migration test alone does not prove old-app compatibility.

The receiver takes a deployment lock, loads the tagged image, checks its commit
label, saves a private database backup, applies alembic upgrade head, and starts
a candidate API with one worker, a non-root user, read-only filesystem, no Linux
capabilities, a 384 MiB RAM limit and bounded Docker logs.

It checks backend health and SELECT 1, validates the proxy config, then switches
Caddy to the candidate and the matching frontend directory. Public HTTPS health
and release.json must pass before the old API is stopped. Failed activation
restores the previous proxy configuration and removes the candidate.

To roll back application code, use the same restricted SSH key:

```bash
ssh -p 24700 -i /path/to/deploy-key qldapm-deploy@SERVER 'rollback FULL_PREVIOUS_COMMIT_SHA'
```

Read /opt/qldapm/previous.json as administrator for the SHA. Rollback does not
downgrade the database; migrations must remain compatible with the previous app.
Review destructive migrations separately. Backups cover public only; Supabase
managed schemas and bucket objects need their own recovery strategy. Local
backups are recovery aids, not an off-server backup service.

Retention keeps the latest three release directories/images, also preserving
current and previous releases, and the latest three database dumps. Monitor
disk use, memory/swap and certificate renewal. Retention runs only after success.

## Verification

```bash
python -m unittest discover -s deployment/tests
ruff check --isolated --select E,F,I,UP deployment
ruff format --check deployment
docker build -f deployment/Dockerfile.backend -t qldapm-backend:COMMIT \
  --label org.opencontainers.image.revision=COMMIT .
bash deployment/tests/smoke.sh qldapm-backend:COMMIT
```

The production smoke requires bundle/frontend to contain a built frontend,
as prepared by CI. It checks SPA deep links, API routing, database migrations,
login cookies and rejection of cross-origin writes with a disposable database.
It never runs migration regression tests against Supabase.

Live checks include /, /login, /profile, /health, /health.json and /release.json
over HTTPS. The public release metadata contains only the commit SHA. Do not
print Docker inspect's full environment or dump private exception/log details
into Jira. Jira records PR, run, deployed commit, public URL and sanitized results.
