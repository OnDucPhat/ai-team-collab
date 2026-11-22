import logging

from fastapi.testclient import TestClient

from app.main import create_app


def test_startup_warns_that_ai_limits_require_one_worker(caplog, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "synthetic-key-not-for-logs")
    with caplog.at_level(logging.WARNING, logger="uvicorn.error.ai"):
        with TestClient(create_app()) as client:
            assert client.get("/health").status_code == 200
    messages = [
        r.getMessage() for r in caplog.records if "ai_limiter_startup" in r.getMessage()
    ]
    assert len(messages) == 1
    assert "scope=process" in messages[0]
    assert "required_workers=1" in messages[0]
    assert "quota_unit=provider_attempt" in messages[0]
    assert "pid=" in messages[0]
    assert "synthetic-key-not-for-logs" not in caplog.text
