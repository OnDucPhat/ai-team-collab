# Load testing the REST API and WebSockets (SCRUM-118)

`backend/scripts/load_test.py` measures the API the way the VPS runs it: one
Uvicorn worker in the production image, with the production container limits.
Run it only against a disposable stack. It registers users and, because
invitations need email, writes workspace and channel memberships straight into
the database. It refuses a Supabase host.

## Run a local, production-like stack

```bash
docker network create lt-net
docker run -d --name lt-db --network lt-net -e POSTGRES_PASSWORD=postgres postgres:17
docker build -f deployment/Dockerfile.backend -t aitc-backend:lt .
docker run --rm --network lt-net \
  -e DATABASE_URL=postgresql://postgres:postgres@lt-db:5432/postgres \
  --entrypoint alembic aitc-backend:lt upgrade head
docker run -d --name lt-api --network lt-net -p 127.0.0.1:8800:8000 \
  --memory 384m --memory-swap 768m --cpus 0.75 --pids-limit 128 \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --cap-drop ALL --security-opt no-new-privileges \
  -e DATABASE_URL=postgresql://postgres:postgres@lt-db:5432/postgres \
  -e SESSION_SECRET=local-load-test-only-session-secret-2026 \
  -e SESSION_COOKIE_SECURE=false \
  aitc-backend:lt
```

Run the load generator in its own container on the same network, so it does not
share the API container's CPU limit:

```bash
docker run --rm --network lt-net -v "$PWD/backend/scripts:/lt:ro" \
  --entrypoint python aitc-backend:lt /lt/load_test.py \
  --base-url http://lt-api:8000 \
  --database-url postgresql://postgres:postgres@lt-db:5432/postgres \
  --users 50 --rest-seconds 60 --think 1 \
  --ws-connections 200 --ws-messages 50 --ws-rate 2
```

Sample the API container while it runs:
`docker stats --format '{{.CPUPerc}} {{.MemUsage}}' lt-api`.
Remove the stack afterwards with `docker rm -f lt-api lt-db` and
`docker network rm lt-net`.

## What the script does

1. Seed: registers the users, then signs all of them in at the same moment.
   This is a worst case for bcrypt on a small CPU. The first user creates a
   workspace and a public channel and posts 60 messages.
2. REST: each virtual user loops for `--rest-seconds`. It lists 50 messages
   (50%), lists channels (20%), sends a message (20%) or reads its session
   (10%), then waits a random 0 to 2 × `--think` seconds.
3. WebSocket: opens `--ws-connections` sockets, at most 5 per user, and joins
   every socket to the channel. It then checks that a 6th socket for one user
   and the 201st socket on the process are refused. One user then sends
   `--ws-messages` messages over REST. The script measures the time from the
   start of each `POST` to each socket's `message.created` event and counts
   the events that never arrive. `--ws-with-rest` runs the REST loop at the
   same time.

The script prints JSON and Markdown tables with p50, p95, p99 and maximum
latency, request rate and errors by status code.

## Limits of a local run

- PostgreSQL runs next to the API, so a query costs no network round trip.
  Production uses Supabase, so every query in the results below will be slower
  there.
- The API runs without Caddy and without TLS.
- The host CPU is faster than a small VPS core, even with `--cpus 0.75`.

## Results, 2026-11-25

Build: `develop` at `b6c4f11`, production image, `--cpus 0.75 --memory 384m`,
local PostgreSQL 17. The ticket gives no targets. These are the assumed
targets: p95 under 500 ms for REST, p95 under 1 s for WebSocket delivery, and
under 1% errors.

No run returned an error or dropped a WebSocket event. Memory peaked at
154 MiB of the 384 MiB limit. From 25 REST users or 100 sockets upward, the
API used its whole CPU limit.

### REST only (1 s average think time)

| Users | Req/s | p50 ms | p95 ms | p99 ms | Errors | Meets target |
|---|---|---|---|---|---|---|
| 10 | 10 | 14–35 | 95–256 | 270–540 | 0 | Yes |
| 25 | 22 | 17–48 | 600–880 | 1060–1260 | 0 | No |
| 50 | 34 | 100–415 | 1040–1470 | 1910–2330 | 0 | No |

The ranges cover the four request types: list messages, list channels, send a
message and read the session.

### WebSocket fan-out (one channel, messages sent one after another)

| Sockets | Delivered | Delivery p50 ms | Delivery p95 ms | `POST` message p50 ms | Meets target |
|---|---|---|---|---|---|
| 25 | 500/500 | 389 | 586 | 450 | Yes |
| 50 | 1000/1000 | 562 | 710 | 623 | Yes |
| 100 | 2000/2000 | 1180 | 1881 | 1382 | No |
| 200 | 10000/10000 | 2614 | 4595 | 3780 | No |

The limits work: the 6th socket of one user and the 201st socket of the process
are refused with HTTP 403. Connect and join takes 0.7–1.3 s at p95.

### A team at work: 30 REST users (2 s think time) and 60 sockets

| Measure | p50 ms | p95 ms |
|---|---|---|
| WebSocket delivery | 736 | 7906 |
| `GET` messages | 4285 | 8119 |
| `POST` message | 8258 | 13683 |

This run misses every target, although each load alone passes at this size.

### Login burst

50 users who sign in at the same moment wait 14.5 s at p50 and 22 s at worst.
bcrypt takes about 0.4 s of CPU per login with the 0.75 CPU limit, and logins
run one after another in effect.

## Findings

1. **WebSocket fan-out costs two database queries per socket.**
   `ConnectionManager.deliver_to_room` checks the session and the channel
   membership again for every socket before it sends each event. A message to a
   room of 100 sockets runs 200 queries in the thread pool, and the `POST` that
   sent it waits for all of them. Delivery time and `POST` time therefore grow
   with room size, and the fan-out takes the CPU that REST requests need. With
   Supabase, each query also pays a network round trip, so production will be
   slower than these results. Two changes would remove most of the cost: check
   each room's users in one query per event, and send events after the `POST`
   response instead of before it.
2. **One worker at 0.75 CPU serves about 10–20 REST requests per second within
   the targets.** That is enough for the planned team of tens of members only
   if they are not all active at once.
3. **A login burst saturates the CPU.** This is acceptable for normal use. The
   login throttle counts failures per email only, so many failed logins for
   different emails can use the same CPU on purpose.
