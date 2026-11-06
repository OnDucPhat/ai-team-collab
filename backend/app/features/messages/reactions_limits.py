"""Per-process admission control; shared state is required before adding workers."""

import math
import time
from threading import Lock
from uuid import UUID

from fastapi import HTTPException

REACTION_LIMIT = 20


class ReactionLimiter:
    def __init__(self, limit: int = 10, window: float = 10) -> None:
        self.limit = limit
        self.window = window
        self._lock = Lock()
        self._entries: dict[tuple[UUID, UUID], list[tuple[object, float]]] = {}
        self._last_sweep = 0.0

    def reserve(self, user_id: UUID, message_id: UUID) -> object:
        key = (user_id, message_id)
        with self._lock:
            now = time.monotonic()
            cutoff = now - self.window
            if now - self._last_sweep >= self.window:
                self._entries = {
                    k: recent
                    for k, entries in self._entries.items()
                    if (recent := [(token, at) for token, at in entries if at > cutoff])
                }
                self._last_sweep = now
            entries = [
                (token, at) for token, at in self._entries.get(key, []) if at > cutoff
            ]
            if len(entries) >= self.limit:
                retry = max(1, math.ceil(entries[0][1] + self.window - now))
                raise HTTPException(
                    429,
                    {"code": "reaction_rate_limited"},
                    headers={"Retry-After": str(retry)},
                )
            token = object()
            self._entries[key] = [*entries, (token, now)]
            return token

    def release(self, user_id: UUID, message_id: UUID, token: object) -> None:
        with self._lock:
            key = (user_id, message_id)
            entries = [
                entry for entry in self._entries.get(key, []) if entry[0] is not token
            ]
            if entries:
                self._entries[key] = entries
            else:
                self._entries.pop(key, None)
