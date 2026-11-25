"""Load test for the REST API and WebSocket fan-out (SCRUM-118).

Run it only against a disposable stack. Invitations need email, so the seed step
writes workspace and channel memberships straight into the database.
"""

import argparse
import asyncio
import json
import math
import random
import time
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx
import psycopg
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

PASSWORD = "load-test-password-2026"
USER_SOCKETS = 5
REST_MIX = (("list_messages", 50), ("list_channels", 20), ("send", 20), ("me", 10))


def percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(q / 100 * len(ordered)) - 1)]


@dataclass
class Recorder:
    samples: dict[str, list[float]] = field(default_factory=lambda: defaultdict(list))
    errors: dict[str, Counter] = field(default_factory=lambda: defaultdict(Counter))

    def add(self, name: str, seconds: float, outcome: int | str, ok: bool) -> None:
        self.samples[name].append(seconds)
        if not ok:
            self.errors[name][str(outcome)] += 1

    def summary(self, duration: float) -> dict[str, dict]:
        result = {}
        for name, values in sorted(self.samples.items()):
            ms = [value * 1000 for value in values]
            failed = sum(self.errors[name].values())
            result[name] = {
                "requests": len(values),
                "errors": failed,
                "error_codes": dict(self.errors[name]),
                "error_rate": round(failed / len(values), 4),
                "rps": round(len(values) / duration, 1) if duration else None,
                "p50_ms": round(percentile(ms, 50), 1),
                "p95_ms": round(percentile(ms, 95), 1),
                "p99_ms": round(percentile(ms, 99), 1),
                "max_ms": round(max(ms), 1),
            }
        return result


@dataclass
class User:
    id: str
    email: str
    cookie: str = ""


@dataclass
class Stack:
    base_url: str
    workspace: str = ""
    channel: str = ""
    users: list[User] = field(default_factory=list)

    @property
    def origin(self) -> str:
        parts = urlsplit(self.base_url)
        return f"{parts.scheme}://{parts.netloc}"

    def headers(self, user: User) -> dict[str, str]:
        return {"Cookie": f"session={user.cookie}", "Origin": self.origin}

    @property
    def messages_path(self) -> str:
        return f"/workspaces/{self.workspace}/channels/{self.channel}/messages"


async def timed(recorder: Recorder, name: str, request) -> httpx.Response | None:
    start = time.perf_counter()
    try:
        response = await request
    except httpx.HTTPError as error:
        recorder.add(name, time.perf_counter() - start, type(error).__name__, False)
        return None
    recorder.add(
        name, time.perf_counter() - start, response.status_code, response.is_success
    )
    return response


def message_body(content: str) -> dict:
    return {
        "content": content,
        "client_request_id": str(uuid.uuid4()),
        "attachment_ids": [],
        "mentions": [],
    }


async def seed(
    client: httpx.AsyncClient, stack: Stack, count: int, database_url: str
) -> Recorder:
    recorder = Recorder()
    run = uuid.uuid4().hex[:8]
    gate = asyncio.Semaphore(5)

    async def register(index: int) -> User:
        email = f"lt-{run}-{index}@loadtest.example.com"
        body = {"email": email, "password": PASSWORD, "display_name": f"LT {index}"}
        async with gate:
            response = await timed(
                recorder,
                "POST /auth/register",
                client.post("/auth/register", json=body),
            )
        if response is None or response.status_code != 201:
            raise SystemExit(f"Registration failed: {response and response.text}")
        return User(response.json()["id"], email)

    stack.users = list(await asyncio.gather(*(register(i) for i in range(count))))

    async def login(user: User) -> None:
        body = {"email": user.email, "password": PASSWORD}
        async with httpx.AsyncClient(base_url=stack.base_url, timeout=60) as own:
            response = await timed(
                recorder, "POST /auth/login (burst)", own.post("/auth/login", json=body)
            )
        if response is None or "session" not in response.cookies:
            raise SystemExit("Login failed during seeding.")
        user.cookie = response.cookies["session"]

    # Every user signs in at once: a worst case for bcrypt on one CPU.
    await asyncio.gather(*(login(user) for user in stack.users))

    owner = stack.users[0]
    response = await client.post(
        "/workspaces", json={"name": f"Load test {run}"}, headers=stack.headers(owner)
    )
    response.raise_for_status()
    stack.workspace = response.json()["id"]
    response = await client.post(
        f"/workspaces/{stack.workspace}/channels",
        json={"name": f"load-{run}"},
        headers=stack.headers(owner),
    )
    response.raise_for_status()
    stack.channel = response.json()["id"]

    members = [user.id for user in stack.users[1:]]
    with psycopg.connect(database_url) as connection:
        connection.execute(
            "INSERT INTO workspace_members (workspace_id, user_id, role) "
            "SELECT %s, unnest(%s::uuid[]), 'member' ON CONFLICT DO NOTHING",
            (stack.workspace, members),
        )
        connection.execute(
            "INSERT INTO channel_members (channel_id, workspace_id, user_id) "
            "SELECT %s, %s, unnest(%s::uuid[]) ON CONFLICT DO NOTHING",
            (stack.channel, stack.workspace, members),
        )

    for index in range(60):
        response = await client.post(
            stack.messages_path,
            json=message_body(f"Seed message {index}"),
            headers=stack.headers(owner),
        )
        response.raise_for_status()
    return recorder


async def rest_load(
    stack: Stack, users: list[User], seconds: float, think: float, recorder: Recorder
) -> None:
    names, weights = zip(*REST_MIX, strict=True)
    deadline = time.perf_counter() + seconds

    async def virtual_user(user: User) -> None:
        headers = stack.headers(user)
        async with httpx.AsyncClient(base_url=stack.base_url, timeout=30) as client:
            while time.perf_counter() < deadline:
                operation = random.choices(names, weights)[0]
                if operation == "list_messages":
                    request = client.get(
                        stack.messages_path, params={"limit": 50}, headers=headers
                    )
                    name = "GET messages"
                elif operation == "list_channels":
                    path = f"/workspaces/{stack.workspace}/channels"
                    request = client.get(path, headers=headers)
                    name = "GET channels"
                elif operation == "send":
                    body = message_body(f"Load {uuid.uuid4().hex}")
                    request = client.post(
                        stack.messages_path, json=body, headers=headers
                    )
                    name = "POST message"
                else:
                    request = client.get("/auth/session", headers=headers)
                    name = "GET /auth/session"
                await timed(recorder, name, request)
                client.cookies.clear()
                if think:
                    await asyncio.sleep(random.uniform(0, 2 * think))

    await asyncio.gather(*(virtual_user(user) for user in users))


@dataclass
class Socket:
    user: User
    received: int = 0
    closed: str | None = None


async def open_socket(
    stack: Stack, user: User, recorder: Recorder, latencies: list, sent: dict
) -> tuple[Socket, asyncio.Task] | None:
    url = stack.base_url.replace("http", "ws", 1) + "/ws"
    start = time.perf_counter()
    try:
        websocket = await connect(
            url,
            origin=stack.origin,
            additional_headers={"Cookie": f"session={user.cookie}"},
            open_timeout=15,
        )
        ready = json.loads(await asyncio.wait_for(websocket.recv(), 15))
        if ready["type"] != "connection.ready":
            raise RuntimeError(ready)
        await websocket.send(
            json.dumps(
                {"type": "channel.join", "payload": {"channel_id": stack.channel}}
            )
        )
        joined = json.loads(await asyncio.wait_for(websocket.recv(), 15))
        if joined["type"] != "channel.joined":
            raise RuntimeError(joined)
    except InvalidStatus as error:
        recorder.add(
            "WS connect+join",
            time.perf_counter() - start,
            error.response.status_code,
            False,
        )
        return None
    except (OSError, TimeoutError, ConnectionClosed, RuntimeError) as error:
        recorder.add(
            "WS connect+join", time.perf_counter() - start, type(error).__name__, False
        )
        return None
    recorder.add("WS connect+join", time.perf_counter() - start, "ok", True)
    socket = Socket(user)

    async def read() -> None:
        try:
            async for raw in websocket:
                event = json.loads(raw)
                if event["type"] != "message.created":
                    continue
                begun = sent.get(event["payload"].get("content"))
                if begun is not None:
                    socket.received += 1
                    latencies.append(time.perf_counter() - begun)
        except ConnectionClosed as error:
            socket.closed = str(error.rcvd.code if error.rcvd else "no close frame")
        else:
            socket.closed = str(websocket.close_code)
        finally:
            await websocket.close()

    return socket, asyncio.create_task(read())


async def probe_limit(stack: Stack, user: User) -> str:
    url = stack.base_url.replace("http", "ws", 1) + "/ws"
    try:
        async with connect(
            url,
            origin=stack.origin,
            additional_headers={"Cookie": f"session={user.cookie}"},
            open_timeout=15,
        ) as websocket:
            await asyncio.wait_for(websocket.recv(), 5)
            return "accepted"
    except InvalidStatus as error:
        return f"rejected HTTP {error.response.status_code}"
    except ConnectionClosed as error:
        return f"closed {error.rcvd.code if error.rcvd else 'without code'}"


async def websocket_load(
    stack: Stack,
    connections: int,
    messages: int,
    rate: float,
    recorder: Recorder,
) -> dict:
    sent: dict[str, float] = {}
    latencies: list[float] = []
    owners = stack.users[: math.ceil(connections / USER_SOCKETS)]
    gate = asyncio.Semaphore(20)

    async def opened(index: int):
        async with gate:
            user = owners[index // USER_SOCKETS]
            return await open_socket(stack, user, recorder, latencies, sent)

    results = [
        item for item in await asyncio.gather(*map(opened, range(connections))) if item
    ]
    sockets = [socket for socket, _ in results]
    tasks = [task for _, task in results]

    limits = {}
    if connections >= 200 and len(stack.users) > len(owners):
        limits["connection_201"] = await probe_limit(stack, stack.users[len(owners)])
    limits["user_socket_6"] = await probe_limit(stack, owners[0])

    sender = stack.users[-1]
    async with httpx.AsyncClient(base_url=stack.base_url, timeout=30) as client:
        for index in range(messages):
            content = f"ws-{index}-{uuid.uuid4().hex[:6]}"
            sent[content] = time.perf_counter()
            await timed(
                recorder,
                "POST message (WS phase)",
                client.post(
                    stack.messages_path,
                    json=message_body(content),
                    headers=stack.headers(sender),
                ),
            )
            client.cookies.clear()
            await asyncio.sleep(1 / rate)
    await asyncio.sleep(5)
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)

    ms = [value * 1000 for value in latencies]
    expected = len(sockets) * messages
    return {
        "connections_requested": connections,
        "connections_open": len(sockets),
        "messages_sent": messages,
        "deliveries_expected": expected,
        "deliveries_received": len(latencies),
        "delivery_ratio": round(len(latencies) / expected, 4) if expected else None,
        "closed_during_run": dict(Counter(s.closed for s in sockets if s.closed)),
        "delivery_p50_ms": round(percentile(ms, 50), 1) if ms else None,
        "delivery_p95_ms": round(percentile(ms, 95), 1) if ms else None,
        "delivery_p99_ms": round(percentile(ms, 99), 1) if ms else None,
        "delivery_max_ms": round(max(ms), 1) if ms else None,
        "limit_probes": limits,
    }


def markdown(summary: dict[str, dict]) -> str:
    lines = [
        "| Request | Count | Errors | Req/s | p50 ms | p95 ms | p99 ms | Max ms |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for name, row in summary.items():
        errors = f"{row['errors']} {row['error_codes']}" if row["errors"] else "0"
        lines.append(
            f"| {name} | {row['requests']} | {errors} | {row['rps']} | "
            f"{row['p50_ms']} | {row['p95_ms']} | {row['p99_ms']} | {row['max_ms']} |"
        )
    return "\n".join(lines)


def guard(database_url: str) -> None:
    host = urlsplit(database_url).hostname or ""
    if "supabase" in host:
        raise SystemExit("Refusing to seed a Supabase database. Use a disposable one.")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--database-url", required=True)
    parser.add_argument("--users", type=int, default=50)
    parser.add_argument("--rest-seconds", type=float, default=60)
    parser.add_argument("--think", type=float, default=1.0)
    parser.add_argument("--ws-connections", type=int, default=200)
    parser.add_argument("--ws-messages", type=int, default=50)
    parser.add_argument("--ws-rate", type=float, default=2)
    parser.add_argument("--ws-with-rest", action="store_true")
    parser.add_argument("--skip-rest", action="store_true")
    args = parser.parse_args()
    guard(args.database_url)

    stack = Stack(args.base_url.rstrip("/"))
    needed = max(args.users, math.ceil(args.ws_connections / USER_SOCKETS) + 2)
    report: dict = {"settings": vars(args)}
    async with httpx.AsyncClient(base_url=stack.base_url, timeout=60) as client:
        started = time.perf_counter()
        seeding = await seed(client, stack, needed, args.database_url)
        report["seed"] = seeding.summary(time.perf_counter() - started)

    if not args.skip_rest:
        recorder = Recorder()
        await rest_load(
            stack, stack.users[: args.users], args.rest_seconds, args.think, recorder
        )
        report["rest"] = recorder.summary(args.rest_seconds)

    if args.ws_connections <= 0:
        emit(report)
        return
    recorder = Recorder()
    started = time.perf_counter()
    fanout = websocket_load(
        stack, args.ws_connections, args.ws_messages, args.ws_rate, recorder
    )
    if args.ws_with_rest:
        seconds = args.ws_messages / args.ws_rate + 15
        background = rest_load(
            stack, stack.users[: args.users], seconds, args.think, recorder
        )
        report["websocket"], _ = await asyncio.gather(fanout, background)
    else:
        report["websocket"] = await fanout
    report["websocket_requests"] = recorder.summary(time.perf_counter() - started)
    emit(report)


def emit(report: dict) -> None:
    print(json.dumps(report, indent=2))
    for section in ("seed", "rest", "websocket_requests"):
        if section in report:
            print(f"\n## {section}\n\n{markdown(report[section])}")


if __name__ == "__main__":
    asyncio.run(main())
