"""Single-worker admission control and bounded, observable AI operations."""

import asyncio
import logging
import random
import time
from collections.abc import Awaitable, Callable
from contextlib import contextmanager
from threading import Lock

from app.features.ai.provider import AIProviderError, TextCompletion

logger = logging.getLogger("uvicorn.error.ai")


class AILimiter:
    def __init__(self):
        self._lock = Lock()
        self._users: dict[str, list[float]] = {}
        self._global: list[float] = []
        self._active: set[str] = set()

    def _check_budget(self, user: str, now: float) -> None:
        self._users = {
            key: recent
            for key, moments in self._users.items()
            if (recent := [t for t in moments if t > now - 60])
        }
        self._global = [t for t in self._global if t > now - 60]
        if len(self._users.get(user, [])) >= 5 or len(self._global) >= 30:
            raise AIProviderError("local_rate_limit")

    @contextmanager
    def reserve(self, user: str):
        with self._lock:
            if user in self._active or len(self._active) >= 2:
                raise AIProviderError("rate_limit")
            self._check_budget(user, time.monotonic())
            self._active.add(user)

        def charge_attempt() -> None:
            with self._lock:
                now = time.monotonic()
                self._check_budget(user, now)
                self._users.setdefault(user, []).append(now)
                self._global.append(now)

        try:
            yield charge_attempt
        finally:
            with self._lock:
                self._active.discard(user)


async def generate_with_retry(
    attempt: Callable[[], Awaitable[TextCompletion]],
    *,
    timeout: float = 30,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> TextCompletion:
    started = time.monotonic()
    attempts = 0
    code = "cancelled"
    try:
        async with asyncio.timeout(timeout):
            for index in range(3):
                attempts += 1
                try:
                    result = await attempt()
                except AIProviderError as error:
                    code = error.code
                    if (
                        not (error.retryable or code in {"timeout", "rate_limit"})
                        or index == 2
                    ):
                        raise
                    await sleep(0.5 * (2**index) + random.uniform(0, 0.25))
                else:
                    code = "ok"
                    if result.usage:
                        logger.info(
                            "ai_usage prompt_tokens=%s completion_tokens=%s "
                            "total_tokens=%s",
                            result.usage.prompt_tokens,
                            result.usage.completion_tokens,
                            result.usage.total_tokens,
                        )
                    return result
    except TimeoutError:
        code = "timeout"
        raise AIProviderError(code) from None
    finally:
        logger.info(
            "ai_operation code=%s attempts=%s elapsed_ms=%s",
            code,
            attempts,
            round((time.monotonic() - started) * 1000),
        )
