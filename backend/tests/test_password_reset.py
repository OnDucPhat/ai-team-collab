import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import text

from app.core.database import get_engine

pytestmark = pytest.mark.skipif(
    not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL is not set"
)
ORIGIN = {"Origin": "http://testserver"}
NEW_PASSWORD = "a fresh password 2"


@pytest.fixture
def mailbox(profile_client, monkeypatch):
    import smtplib

    monkeypatch.setenv("SMTP_HOST", "localhost")
    monkeypatch.setenv("SMTP_PORT", "1025")
    monkeypatch.setenv("SMTP_SECURITY", "none")
    monkeypatch.setenv("SMTP_FROM", "accounts@example.com")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
    messages = []

    class MailServer:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def send_message(self, message):
            messages.append(message)

    monkeypatch.setattr(smtplib, "SMTP", MailServer)
    return messages


def request_reset(client, email="ada@example.com"):
    return client.post("/auth/forgot-password", json={"email": email}, headers=ORIGIN)


def mail_token(mailbox):
    link = next(
        line
        for line in mailbox[-1].get_content().splitlines()
        if line.startswith("http")
    )
    return parse_qs(urlsplit(link).fragment)["token"][0]


def reset(client, token, password=NEW_PASSWORD):
    return client.post(
        "/auth/reset-password",
        json={"token": token, "new_password": password},
        headers=ORIGIN,
    )


def test_request_is_generic_and_stores_only_expiring_hash(profile_client, mailbox):
    client = profile_client
    known = request_reset(client, " ADA@Example.com ")
    missing = request_reset(client, "missing@example.com")
    assert known.status_code == missing.status_code == 202
    assert known.json() == missing.json()
    assert known.headers["cache-control"] == "no-store"
    assert len(mailbox) == 1
    assert mailbox[0]["To"] == "ada@example.com"
    token = mail_token(mailbox)
    assert len(token) == 43
    with get_engine().connect() as connection:
        row = connection.execute(text("SELECT * FROM password_reset_tokens")).one()
        assert row.token_hash == hashlib.sha256(token.encode()).hexdigest()
        remaining = connection.scalar(
            text(
                "SELECT EXTRACT(EPOCH FROM (expires_at - now())) "
                "FROM password_reset_tokens"
            )
        )
        assert 1700 < remaining <= 1800


def test_reset_changes_login_revokes_sessions_and_cannot_be_replayed(
    profile_client, mailbox
):
    client = profile_client
    old_cookie = client.cookies.get("session")
    request_reset(client)
    token = mail_token(mailbox)
    response = reset(client, token)
    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"
    assert reset(client, token).status_code == 400
    client.cookies.set("session", old_cookie)
    assert client.get("/auth/session").status_code == 401
    assert (
        client.post(
            "/auth/login",
            json={"email": "ada@example.com", "password": "correct horse 1"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/auth/login", json={"email": "ada@example.com", "password": NEW_PASSWORD}
        ).status_code
        == 200
    )


def test_latest_request_invalidates_previous_link(profile_client, mailbox):
    request_reset(profile_client)
    old = mail_token(mailbox)
    request_reset(profile_client)
    latest = mail_token(mailbox)
    assert latest != old
    assert reset(profile_client, old).status_code == 400
    assert reset(profile_client, latest).status_code == 204


def test_expired_link_cannot_change_password(profile_client, mailbox):
    request_reset(profile_client)
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE password_reset_tokens "
                "SET expires_at = now() - interval '1 second'"
            )
        )
    assert reset(profile_client, mail_token(mailbox)).status_code == 400
    assert profile_client.get("/auth/session").status_code == 200


@pytest.mark.parametrize(
    "password", ["short1", "onlyletters", "12345678", "é" * 36 + "1"]
)
def test_invalid_new_password_does_not_consume_link(profile_client, mailbox, password):
    request_reset(profile_client)
    token = mail_token(mailbox)
    response = reset(profile_client, token, password)
    assert response.status_code == 422
    assert password not in response.text
    assert response.headers["cache-control"] == "no-store"
    assert reset(profile_client, token).status_code == 204


def test_requests_are_rate_limited_for_both_known_and_unknown_emails(
    profile_client, mailbox
):
    for email in ["ada@example.com", "missing@example.com"]:
        for _ in range(5):
            assert request_reset(profile_client, email).status_code == 202
        response = request_reset(profile_client, email)
        assert response.status_code == 429
        assert int(response.headers["retry-after"]) > 0


def test_untrusted_origin_and_invalid_tokens_are_rejected(profile_client, mailbox):
    request_reset(profile_client)
    token = mail_token(mailbox)
    assert (
        profile_client.post(
            "/auth/reset-password",
            json={"token": token, "new_password": NEW_PASSWORD},
            headers={"Origin": "https://evil.example"},
        ).status_code
        == 403
    )
    assert reset(profile_client, "A" * 43).status_code == 400
    assert reset(profile_client, token).status_code == 204


def test_simultaneous_resets_only_succeed_once(profile_client, mailbox):
    request_reset(profile_client)
    token = mail_token(mailbox)
    from sqlalchemy.orm import Session

    from app.features.auth.password_reset import InvalidResetToken, change_password

    def consume():
        with Session(get_engine()) as session:
            try:
                change_password(session, token, NEW_PASSWORD)
                return True
            except InvalidResetToken:
                return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: consume(), range(2))) == [False, True]


def test_missing_mail_settings_fail_equally_for_all_emails(profile_client, monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    for email in ["ada@example.com", "missing@example.com"]:
        response = request_reset(profile_client, email)
        assert response.status_code == 503
        assert response.headers["cache-control"] == "no-store"


def test_successful_resets_do_not_share_a_five_attempt_global_budget(
    profile_client, mailbox
):
    client = profile_client
    client.post(
        "/auth/register",
        json={
            "email": "grace@example.com",
            "password": "initial password 1",
            "display_name": "Grace",
        },
    )
    for _ in range(3):
        for email in ["ada@example.com", "grace@example.com"]:
            assert request_reset(client, email).status_code == 202
            assert reset(client, mail_token(mailbox)).status_code == 204


def test_mail_transport_failure_does_not_reveal_account_or_secrets(
    profile_client, mailbox, monkeypatch, caplog
):
    import smtplib

    def fail(*args, **kwargs):
        raise smtplib.SMTPException("secret transport reply")

    monkeypatch.setattr(smtplib, "SMTP", fail)
    known = request_reset(profile_client)
    missing = request_reset(profile_client, "missing@example.com")
    assert known.status_code == missing.status_code == 202
    assert known.json() == missing.json()
    assert "secret transport reply" not in caplog.text
    assert "ada@example.com" not in caplog.text


def test_invalid_token_attempts_are_throttled(profile_client, mailbox):
    for _ in range(5):
        assert reset(profile_client, "A" * 43).status_code == 400
    blocked = reset(profile_client, "A" * 43)
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


def test_deleted_account_cannot_use_reset_link(profile_client, mailbox):
    request_reset(profile_client)
    token = mail_token(mailbox)
    with get_engine().begin() as connection:
        connection.execute(text("DELETE FROM users"))
    assert reset(profile_client, token).status_code == 400


def test_delayed_logout_cannot_restore_a_session_revoked_by_reset(
    profile_client, mailbox
):
    from uuid import UUID

    from fastapi import Request, Response
    from sqlalchemy.orm import Session

    from app.core.identity import AuthenticatedUser
    from app.features.auth.models import User
    from app.features.auth.router import logout

    client = profile_client
    identity = UUID(client.get("/auth/session").json()["id"])
    with Session(get_engine()) as delayed_session:
        # Model a logout that loaded its user before either reset completed.
        delayed_user = delayed_session.get(User, identity)
        assert delayed_user.session_version == 1
        request_reset(client)
        assert reset(client, mail_token(mailbox)).status_code == 204
        client.post(
            "/auth/login",
            json={
                "email": "ada@example.com",
                "password": NEW_PASSWORD,
            },
        )
        revoked_cookie = client.cookies.get("session")
        request_reset(client)
        assert (
            reset(client, mail_token(mailbox), "a third password 3").status_code == 204
        )
        request = Request({"type": "http", "headers": []})
        request.state.current_user = AuthenticatedUser(id=identity)
        logout(request, Response(), delayed_session)
    client.cookies.set("session", revoked_cookie)
    assert client.get("/auth/session").status_code == 401
