"""In-memory sliding-window rate limiting for authentication endpoints.

The API runs as a single process, so a per-process limiter is enough to blunt
online password guessing and bcrypt CPU exhaustion. Replace with a shared store
(Redis) before scaling to more than one worker.
"""

import math
import time
from collections.abc import Iterable
from threading import Lock

ATTEMPT_LIMIT = 5
WINDOW_SECONDS = 15 * 60


class RateLimiter:
    def __init__(
        self, attempt_limit: int = ATTEMPT_LIMIT, window_seconds: float = WINDOW_SECONDS
    ) -> None:
        self._attempt_limit = attempt_limit
        self._window_seconds = window_seconds
        self._failures: dict[str, list[float]] = {}
        self._lock = Lock()

    def _recent(self, key: str, now: float) -> list[float]:
        cutoff = now - self._window_seconds
        recent = [moment for moment in self._failures.get(key, []) if moment > cutoff]
        if recent:
            self._failures[key] = recent
        else:
            self._failures.pop(key, None)
        return recent

    def retry_after(self, keys: Iterable[str]) -> int | None:
        """Seconds a blocked caller must wait, or None when still allowed."""
        now = time.monotonic()
        soonest: float | None = None
        with self._lock:
            for key in keys:
                recent = self._recent(key, now)
                if len(recent) >= self._attempt_limit:
                    remaining = recent[0] + self._window_seconds - now
                    soonest = remaining if soonest is None else min(soonest, remaining)
        if soonest is None:
            return None
        return max(1, math.ceil(soonest))

    def record_failure(self, keys: Iterable[str]) -> None:
        now = time.monotonic()
        with self._lock:
            for key in keys:
                self._failures.setdefault(key, []).append(now)

    def reset(self, keys: Iterable[str]) -> None:
        with self._lock:
            for key in keys:
                self._failures.pop(key, None)
