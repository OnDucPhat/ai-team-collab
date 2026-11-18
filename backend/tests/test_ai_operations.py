import asyncio
from uuid import uuid4

import pytest

from app.features.ai.operations import AILimiter, generate_with_retry
from app.features.ai.provider import AIProviderError, TextCompletion, TokenUsage


def test_retry_rechecks_access_and_logs_only_usage(caplog):
    calls = []

    async def attempt():
        calls.append("checked")
        if len(calls) < 3:
            raise AIProviderError("rate_limit")
        return TextCompletion("private output", "model", TokenUsage(2, 1, 3))

    async def no_wait(_):
        pass

    with caplog.at_level("INFO"):
        result = asyncio.run(generate_with_retry(attempt, sleep=no_wait))
    assert result.text == "private output"
    assert len(calls) == 3
    assert "private output" not in caplog.text
    assert "total_tokens=3" in caplog.text


@pytest.mark.parametrize("code", ["credentials", "configuration", "invalid_response"])
def test_nontransient_errors_are_not_retried(code):
    calls = []

    async def attempt():
        calls.append(1)
        raise AIProviderError(code)

    with pytest.raises(AIProviderError, match=code):
        asyncio.run(generate_with_retry(attempt))
    assert len(calls) == 1


def test_limiter_reserves_atomically_and_releases_slots():
    limiter = AILimiter()
    first, second = str(uuid4()), str(uuid4())
    with limiter.reserve(first):
        with pytest.raises(AIProviderError, match="rate_limit"):
            with limiter.reserve(first):
                pass
        with limiter.reserve(second):
            with pytest.raises(AIProviderError, match="rate_limit"):
                with limiter.reserve(str(uuid4())):
                    pass
    with limiter.reserve(first):
        pass


def test_single_deadline_includes_waits_and_releases_limiter():
    limiter = AILimiter()

    async def attempt():
        await asyncio.sleep(1)

    async def run():
        with limiter.reserve("user"):
            await generate_with_retry(attempt, timeout=0.01)

    with pytest.raises(AIProviderError, match="timeout"):
        asyncio.run(run())
    with limiter.reserve("user"):
        pass


def test_limiter_counts_provider_attempts_and_expires_windows(monkeypatch):
    from app.features.ai import operations

    now = [100.0]
    monkeypatch.setattr(operations.time, "monotonic", lambda: now[0])
    limiter = AILimiter()
    with limiter.reserve("user"):
        pass
    with limiter.reserve("user") as charge:
        for _ in range(5):
            charge()
        with pytest.raises(AIProviderError, match="local_rate_limit"):
            charge()
    with pytest.raises(AIProviderError, match="rate_limit"):
        with limiter.reserve("user"):
            pass
    for index in range(25):
        with limiter.reserve(str(index)) as charge:
            charge()
    with pytest.raises(AIProviderError, match="rate_limit"):
        with limiter.reserve("another"):
            pass
    now[0] += 61
    with limiter.reserve("user"):
        pass
