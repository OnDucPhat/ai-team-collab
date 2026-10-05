"""In-memory sliding-window rate limiting for authentication endpoints.

The API runs as a single process, so a per-process limiter is enough to blunt
online password guessing and bcrypt CPU exhaustion. The limit is counted per
process, so running more workers multiplies it; replace with a shared store
(Redis) before scaling past one worker.
"""

import math
import os
import time
from collections.abc import Iterable
from threading import Lock

ATTEMPT_LIMIT = 5
WINDOW_SECONDS = 15 * 60
# Drop keys that fell out of the window once this many failures accumulate, so a
# spray of distinct IPs or emails cannot grow the dict without bound.
SWEEP_EVERY = 256


def trust_client_ip() -> bool:
    """Whether request.client.host is a real client IP, not a proxy's.

    Enable only when uvicorn is run with --proxy-headers and
    --forwarded-allow-ips so the forwarded client address can be trusted.
    """
    return os.environ.get("RATE_LIMIT_TRUST_CLIENT_IP", "false").lower() == "true"


class RateLimiter:
    def __init__(
        self, attempt_limit: int = ATTEMPT_LIMIT, window_seconds: float = WINDOW_SECONDS
    ) -> None:
        self._attempt_limit = attempt_limit
        self._window_seconds = window_seconds
        self._failures: dict[str, list[float]] = {}
        self._writes_since_sweep = 0
        self._lock = Lock()

    def _recent(self, key: str, now: float) -> list[float]:
        cutoff = now - self._window_seconds
        recent = [moment for moment in self._failures.get(key, []) if moment > cutoff]
        if recent:
            self._failures[key] = recent
        else:
            self._failures.pop(key, None)
        return recent

    def _sweep(self, now: float) -> None:
        cutoff = now - self._window_seconds
        for key in list(self._failures):
            recent = [moment for moment in self._failures[key] if moment > cutoff]
            if recent:
                self._failures[key] = recent
            else:
                del self._failures[key]

    def retry_after(self, keys: Iterable[str]) -> int | None:
        """Seconds a blocked caller must wait, or None when still allowed.

        When several keys are blocked the caller waits for the last one to
        clear, so this returns the longest remaining window.
        """
        now = time.monotonic()
        longest: float | None = None
        with self._lock:
            for key in keys:
                recent = self._recent(key, now)
                if len(recent) >= self._attempt_limit:
                    remaining = recent[0] + self._window_seconds - now
                    longest = remaining if longest is None else max(longest, remaining)
        if longest is None:
            return None
        return max(1, math.ceil(longest))

    def record_failure(self, keys: Iterable[str]) -> None:
        now = time.monotonic()
        with self._lock:
            for key in keys:
                self._failures.setdefault(key, []).append(now)
                self._writes_since_sweep += 1
            if self._writes_since_sweep >= SWEEP_EVERY:
                self._sweep(now)
                self._writes_since_sweep = 0

    def reset(self, keys: Iterable[str]) -> None:
        with self._lock:
            for key in keys:
                self._failures.pop(key, None)
