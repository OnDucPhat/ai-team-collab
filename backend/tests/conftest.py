import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.core.database import dispose_engine
from app.main import create_app

BACKEND = Path(__file__).resolve().parents[1]
URL = os.environ.get("TEST_DATABASE_URL")


@pytest.fixture
def profile_client(monkeypatch):
    if not URL:
        pytest.skip("TEST_DATABASE_URL is not set")
    dispose_engine()
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("SESSION_SECRET", "local-test-secret-with-at-least-32-bytes")
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    config = Config(str(BACKEND / "alembic.ini"))
    command.upgrade(config, "head")
    try:
        with TestClient(create_app()) as client:
            registration = client.post(
                "/auth/register",
                json={
                    "email": "ada@example.com",
                    "password": "correct horse 1",
                    "display_name": "Ada",
                },
            )
            login = client.post(
                "/auth/login",
                json={"email": "ada@example.com", "password": "correct horse 1"},
            )
            assert registration.status_code == 201
            assert login.status_code == 200
            yield client
    finally:
        dispose_engine()
        command.downgrade(config, "base")
