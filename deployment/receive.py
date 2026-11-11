#!/usr/bin/env python3
"""Root-owned receiver for a restricted SSH key; never log secrets."""

import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path, PurePosixPath

BASE = Path("/opt/qldapm")
CADDYFILE = Path("/etc/caddy/Caddyfile")
MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024


class ReleaseError(RuntimeError):
    pass


def parse_command(command):
    match = re.fullmatch(r"(deploy|rollback) ([0-9a-f]{40})", command)
    if not match:
        raise ReleaseError("Only deploy/rollback of a full commit SHA is allowed.")
    return match.groups()


def extract_release(stream, directory, sha):
    seen, total = set(), 0
    try:
        with tarfile.open(fileobj=stream, mode="r|gz") as archive:
            for member in archive:
                path = PurePosixPath(member.name)
                name = str(path)
                if (
                    path.is_absolute()
                    or ".." in path.parts
                    or "\\" in name
                    or not path.parts
                    or name in seen
                    or len(seen) >= 5000
                    or not (
                        name in {"backend-image.tar.gz", "release.json"}
                        or path.parts[0] == "frontend"
                    )
                    or not (member.isfile() or member.isdir())
                ):
                    raise ReleaseError("Unsafe release archive.")
                seen.add(name)
                total += member.size
                if member.size < 0 or total > MAX_EXTRACTED_BYTES:
                    raise ReleaseError("Release archive is too large.")
                target = directory / name
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with (
                        archive.extractfile(member) as source,
                        target.open("xb") as output,
                    ):
                        shutil.copyfileobj(source, output)
                    target.chmod(0o644)
        required = [
            "backend-image.tar.gz",
            "release.json",
            "frontend/index.html",
            "frontend/health.json",
        ]
        if not all((directory / name).is_file() for name in required):
            raise ReleaseError("Incomplete release.")
        if (directory / "release.json").stat().st_size > 4096:
            raise ReleaseError("Invalid release metadata.")
        if json.loads((directory / "release.json").read_text()) != {"commit": sha}:
            raise ReleaseError("Release commit does not match requested commit.")
        if (
            json.loads((directory / "frontend/health.json").read_text()).get("status")
            != "ok"
        ):
            raise ReleaseError("Frontend health artifact is invalid.")
    except (tarfile.TarError, OSError, ValueError, AttributeError) as error:
        raise ReleaseError("Invalid release archive.") from error


def caddy_config(domain, release, port):
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]*\.[a-z]{2,}", domain) or port not in (
        8111,
        8112,
    ):
        raise ReleaseError("Invalid public origin or backend port.")
    return f"""{domain} {{
    encode zstd gzip
    header X-Content-Type-Options nosniff
    header Referrer-Policy strict-origin-when-cross-origin
    @backend {{
        path /health /auth /auth/* /users /users/* /workspaces /workspaces/*
        path /channels /channels/* /notifications /notifications/* /ws /ws/*
        path /docs /docs/* /redoc /openapi.json
    }}
    handle @backend {{
        reverse_proxy 127.0.0.1:{port}
    }}
    handle {{
        root * {release}/frontend
        route {{
            try_files {{path}} /index.html
            @html path /index.html /health.json /release.json
            header @html Cache-Control "no-store"
            @assets path /assets/*
            header @assets Cache-Control "public, max-age=31536000, immutable"
            file_server
        }}
    }}
}}
"""


def run(args, *, output=None, capture=False, timeout=600):
    result = subprocess.run(
        args,
        stdout=subprocess.PIPE if capture else output or subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=timeout,
        check=False,
    )
    if result.returncode:
        raise ReleaseError(
            f"{args[0]} operation failed (details withheld to protect credentials)."
        )
    return result.stdout.decode().strip() if capture else None


def health(port):
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/health", timeout=3
        ) as response:
            return json.load(response) == {"service": "backend", "status": "ok"}
    except (OSError, ValueError):
        return False


def atomic_write(path, value, mode=0o644):
    temporary = path.with_suffix(path.suffix + ".new")
    temporary.write_text(value)
    temporary.chmod(mode)
    temporary.replace(path)


def save_backup(sha):
    backup = BASE / "backups" / f"{time.time_ns()}-{sha[:12]}.dump"
    try:
        with backup.open("xb") as output:
            backup.chmod(0o600)
            run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--memory",
                    "256m",
                    "--memory-swap",
                    "512m",
                    "--env-file",
                    str(BASE / "secrets/backup.env"),
                    "postgres:17",
                    "pg_dump",
                    "--format=custom",
                    "--no-owner",
                    "--no-acl",
                    "--schema=public",
                ],
                output=output,
            )
    except Exception:
        backup.unlink(missing_ok=True)
        raise
    print("Public schema/data backup saved before migration.", flush=True)


def activate(sha, release, *, migrate):
    config = json.loads((BASE / "config.json").read_text())
    state_path = BASE / "current.json"
    previous = json.loads(state_path.read_text()) if state_path.exists() else None
    if previous and previous["commit"] == sha and health(previous["port"]):
        print(json.dumps({"status": "ok", "commit": sha, "already_deployed": True}))
        return
    image = f"qldapm-backend:{sha}"
    revision = run(
        [
            "docker",
            "image",
            "inspect",
            "--format",
            '{{index .Config.Labels "org.opencontainers.image.revision"}}',
            image,
        ],
        capture=True,
    )
    if revision != sha:
        raise ReleaseError("Backend image commit label mismatch.")
    common = [
        "--env-file",
        str(BASE / "secrets/backend.env"),
        "--memory",
        "384m",
        "--memory-swap",
        "768m",
        "--cpus",
        "0.75",
        "--pids-limit",
        "128",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=32m",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
    ]
    if migrate:
        save_backup(sha)
        run(
            [
                "docker",
                "run",
                "--rm",
                *common,
                image,
                "python",
                "-m",
                "alembic",
                "upgrade",
                "head",
            ]
        )
        print("Migration completed.", flush=True)
    port = 8112 if previous and previous["port"] == 8111 else 8111
    name = f"qldapm-api-{sha[:12]}"
    subprocess.run(
        ["docker", "rm", "-f", name],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    old_caddy = CADDYFILE.read_text()
    switched = False
    try:
        run(
            [
                "docker",
                "run",
                "-d",
                "--name",
                name,
                "--restart",
                "unless-stopped",
                "--log-opt",
                "max-size=5m",
                "--log-opt",
                "max-file=2",
                "-p",
                f"127.0.0.1:{port}:8000",
                *common,
                image,
            ]
        )
        for _ in range(30):
            if health(port):
                break
            time.sleep(2)
        else:
            raise ReleaseError("Candidate backend did not become healthy.")
        run(
            [
                "docker",
                "exec",
                name,
                "python",
                "-c",
                (
                    "from app.core.database import get_engine; "
                    "from sqlalchemy import text; c=get_engine().connect(); "
                    'assert c.execute(text("SELECT 1")).scalar()==1; c.close()'
                ),
            ]
        )
        if previous:
            old_assets = BASE / "releases" / previous["commit"] / "frontend/assets"
            if old_assets.exists():
                for source in old_assets.iterdir():
                    target = release / "frontend/assets" / source.name
                    if source.is_file() and not target.exists():
                        shutil.copyfile(source, target)
        candidate = BASE / "Caddyfile.next"
        candidate.write_text(caddy_config(config["domain"], release, port))
        run(["caddy", "validate", "--config", str(candidate), "--adapter", "caddyfile"])
        atomic_write(CADDYFILE, candidate.read_text())
        switched = True
        run(["systemctl", "reload", "caddy"])
        for _ in range(30):
            try:
                with urllib.request.urlopen(
                    "https://" + config["domain"] + "/health", timeout=5
                ) as response:
                    assert json.load(response) == {"service": "backend", "status": "ok"}
                with urllib.request.urlopen(
                    "https://" + config["domain"] + "/release.json", timeout=5
                ) as response:
                    assert json.load(response) == {"commit": sha}
                break
            except (OSError, ValueError, AssertionError):
                time.sleep(2)
        else:
            raise ReleaseError("Public HTTPS checks failed.")
        state = {"commit": sha, "port": port, "container": name}
        if previous:
            atomic_write(BASE / "previous.json", json.dumps(previous))
        atomic_write(state_path, json.dumps(state))
        print(json.dumps({"status": "ok", **state}), flush=True)
    except Exception:
        if switched:
            atomic_write(CADDYFILE, old_caddy)
            run(["systemctl", "reload", "caddy"])
        subprocess.run(
            ["docker", "rm", "-f", name],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        raise
    if previous:
        subprocess.run(
            ["docker", "rm", "-f", previous["container"]],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def main(command):
    import fcntl

    action, sha = parse_command(command)
    os.umask(0o022)
    with (BASE / "deploy.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        release = BASE / "releases" / sha
        if action == "deploy":
            with tempfile.TemporaryDirectory(prefix="incoming-", dir=BASE) as incoming:
                directory = Path(incoming)
                bundle = directory / "bundle.tgz"
                total = 0
                with bundle.open("wb") as output:
                    while chunk := sys.stdin.buffer.read(1024 * 1024):
                        total += len(chunk)
                        if total > MAX_ARCHIVE_BYTES:
                            raise ReleaseError("Incoming bundle exceeds limit.")
                        output.write(chunk)
                extracted = directory / "release"
                extracted.mkdir()
                with bundle.open("rb") as stream:
                    extract_release(stream, extracted, sha)
                run(["docker", "load", "-i", str(extracted / "backend-image.tar.gz")])
                (extracted / "backend-image.tar.gz").unlink()
                shutil.copyfile(
                    extracted / "release.json", extracted / "frontend/release.json"
                )
                if not release.exists():
                    extracted.rename(release)
        if not (release / "release.json").is_file():
            raise ReleaseError("Requested release is not installed.")
        activate(sha, release, migrate=action == "deploy")
        prune_old_releases()


def prune_old_releases():
    releases = sorted(
        (
            path
            for path in (BASE / "releases").iterdir()
            if re.fullmatch(r"[0-9a-f]{40}", path.name)
            and path.is_dir()
            and not path.is_symlink()
        ),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    keep = {path.name for path in releases[:3]}
    for name in ("current.json", "previous.json"):
        state = BASE / name
        if state.exists():
            keep.add(json.loads(state.read_text())["commit"])
    for release in releases:
        if release.name not in keep:
            shutil.rmtree(release)
            subprocess.run(
                ["docker", "image", "rm", "qldapm-backend:" + release.name],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
    backups = sorted(
        (BASE / "backups").glob("*.dump"),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    for backup in backups[3:]:
        backup.unlink()


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ReleaseError("Expected one SSH command argument.")
        main(sys.argv[1])
    except (ReleaseError, OSError, subprocess.TimeoutExpired, ValueError):
        print(
            "Deployment failed; previous application retained where available. "
            "Inspect private server state; no automatic database downgrade.",
            file=sys.stderr,
        )
        sys.exit(1)
