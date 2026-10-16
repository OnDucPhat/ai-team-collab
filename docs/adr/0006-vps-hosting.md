# ADR-0006: VPS hosting with Supabase and same-origin HTTPS

- Status: Selected by the Tech Lead; implementation pending PR review
- Date: 2026-10-12
- Ticket: [SCRUM-74](https://6agents.atlassian.net/browse/SCRUM-74)

The Tech Lead reopened deployment and supplied an Ubuntu 24.04 VPS and a DuckDNS
domain. Frontend and backend run on this VPS; the database stays on Supabase
PostgreSQL, as specified in ADR-0001. Render is abandoned and GitHub Pages is
replaced for this application.

GitHub builds the static Vite frontend and a production FastAPI image after
checks. Caddy serves frontend files and proxies API paths under the same HTTPS
origin, preserving the public Host and scheme for secure cookies and CSRF.
The backend uses one worker and binds only on loopback through Docker; WebSocket
rooms remain process-local. The development Compose stack is not deployed.

Deployments are immutable commit bundles delivered by a restricted SSH key.
Credentials stay on the VPS. A candidate backend must pass health/database checks
before switching the proxy; failed activation restores the previous application.
Migrations run after a private backup and are not automatically downgraded.

The initial VPS has 1 CPU, 1 GB RAM and 20 GB disk. Build work remains on GitHub;
memory/log/release retention limits and swap bound resource use. This is a demo
baseline, not a load-tested capacity guarantee. A single VPS remains a single
point of failure, and local public-schema backups do not replace off-server
recovery. See [the runbook](../guides/vps-deployment.md).
