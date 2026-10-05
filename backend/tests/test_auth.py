import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import bcrypt
import jwt
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.database import get_engine, get_session
from app.features.auth import service
from app.features.auth.schemas import RegisterRequest
from app.features.auth.service import hash_password
from app.features.auth.session import SessionConfigurationError, session_cookie_secure
from app.main import create_app

BACKEND_DIR = Path(__file__).resolve().parents[1]

# These tests migrate the database up and down, so they never use DATABASE_URL.
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
SESSION_SECRET = "test-secret-that-is-at-least-32-bytes"
# Sentinel marking a claim that session_token() should omit entirely.
DROP = object()
requires_database = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)

VALID = {
    "email": "ada@example.com",
    "password": "correct horse 1",
    "display_name": "Ada Lovelace",
}
INVALID_CREDENTIALS = {"detail": "Incorrect email or password."}
NOT_AUTHENTICATED = {"detail": "Not authenticated."}
TOO_LONG_EMAIL = "a" * 64 + "@" + ".".join(["b" * 63] * 3) + ".com"


def registration(**changes: object) -> dict[str, object]:
    return {**VALID, **changes}


class UnusedSession:
    """Stands in for the database in requests that must fail validation first."""

    def __getattr__(self, name: str):
        raise AssertionError(f"the request reached the database (Session.{name})")


@pytest.fixture
def client_without_database():
    app = create_app()
    app.dependency_overrides[get_session] = UnusedSession
    with TestClient(app) as client:
        yield client


@pytest.fixture
def client(monkeypatch):
    # Set before Alembic runs, or migrations/env.py loads backend/.env instead.
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(config, "head")
    try:
        with TestClient(create_app()) as client:
            yield client
    finally:
        command.downgrade(config, "base")


@pytest.fixture
def client_without_session_secret(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.delenv("SESSION_SECRET", raising=False)
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(config, "head")
    try:
        with TestClient(create_app()) as client:
            yield client
    finally:
        command.downgrade(config, "base")


@pytest.fixture
def client_with_secure_cookies(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("SESSION_SECRET", SESSION_SECRET)
    # Leave SESSION_COOKIE_SECURE unset so the production default (true) applies.
    monkeypatch.delenv("SESSION_COOKIE_SECURE", raising=False)
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(config, "head")
    try:
        with TestClient(create_app()) as client:
            yield client
    finally:
        command.downgrade(config, "base")


def session_token(secret: str = SESSION_SECRET, algorithm: str = "HS256", **claims):
    """Encode a session token, overriding or dropping (value DROP) claims."""
    payload = {
        "sub": str(uuid.uuid4()),
        "iat": datetime.now(UTC),
        "exp": datetime.now(UTC) + timedelta(hours=1),
        "iss": "ai-team-collab",
        "ver": 1,
    }
    payload.update(claims)
    kept = {name: value for name, value in payload.items() if value is not DROP}
    return jwt.encode(kept, secret, algorithm=algorithm)


def stored_users():
    with get_engine().connect() as connection:
        return connection.execute(
            text("SELECT id, email, password_hash, display_name FROM users")
        ).all()


def test_request_trims_and_lowercases_the_email_and_trims_the_name():
    request = RegisterRequest(
        email="  Ada@Example.COM ", password="correct horse 1", display_name=" Ada "
    )

    assert request.email == "ada@example.com"
    assert request.display_name == "Ada"


def test_password_is_hashed_with_bcrypt():
    hashed = hash_password("correct horse 1")

    assert hashed.startswith("$2b$")
    assert bcrypt.checkpw(b"correct horse 1", hashed.encode())


@pytest.mark.parametrize(
    ("field", "body"),
    [
        pytest.param("email", registration(email="ada.example.com"), id="no-at-sign"),
        pytest.param("email", registration(email="ada@localhost"), id="no-domain"),
        pytest.param("email", registration(email=""), id="empty-email"),
        pytest.param("email", registration(email=TOO_LONG_EMAIL), id="email-over-254"),
        pytest.param("email", registration(email=None), id="null-email"),
        pytest.param(
            "password",
            {k: v for k, v in VALID.items() if k != "password"},
            id="missing-password",
        ),
        pytest.param("display_name", registration(display_name="   "), id="blank-name"),
        pytest.param(
            "display_name", registration(display_name="x" * 101), id="name-over-100"
        ),
    ],
)
def test_malformed_input_is_rejected(client_without_database, field, body):
    response = client_without_database.post("/auth/register", json=body)

    assert response.status_code == 422
    assert [error["loc"] for error in response.json()["detail"]] == [["body", field]]


@pytest.mark.parametrize(
    "password",
    [
        pytest.param("abc1234", id="seven-characters"),
        pytest.param("password", id="no-digit"),
        pytest.param("12345678", id="no-letter"),
        pytest.param("a1" * 36 + "b", id="73-bytes"),
        pytest.param("é" * 36 + "1", id="37-characters-but-73-bytes"),
    ],
)
def test_weak_or_overlong_password_is_rejected(client_without_database, password):
    response = client_without_database.post(
        "/auth/register", json=registration(password=password)
    )

    assert response.status_code == 422
    assert [error["loc"] for error in response.json()["detail"]] == [
        ["body", "password"]
    ]


def test_registration_contract_is_published_without_the_password_hash(
    client_without_database,
):
    schema = client_without_database.get("/openapi.json").json()

    responses = schema["paths"]["/auth/register"]["post"]["responses"]
    assert {"201", "409", "422"} <= set(responses)
    registered = schema["components"]["schemas"]["RegisteredUser"]["properties"]
    assert set(registered) == {"id", "email", "display_name", "created_at"}


def test_login_and_session_contracts_are_published(client_without_database):
    schema = client_without_database.get("/openapi.json").json()

    login = schema["paths"]["/auth/login"]["post"]
    assert {"200", "401", "422"} <= set(login["responses"])
    assert set(schema["components"]["schemas"]["LoginRequest"]["properties"]) == {
        "email",
        "password",
    }
    assert set(schema["paths"]["/auth/session"]["get"]["responses"]) == {
        "200",
        "401",
    }
    assert set(schema["paths"]["/auth/logout"]["post"]["responses"]) == {"204"}


@requires_database
def test_valid_registration_stores_the_user(client):
    response = client.post(
        "/auth/register",
        json=registration(email="  Ada@Example.COM ", display_name=" Ada Lovelace "),
    )

    assert response.status_code == 201
    body = response.json()
    assert set(body) == {"id", "email", "display_name", "created_at"}
    assert body["email"] == "ada@example.com"
    assert body["display_name"] == "Ada Lovelace"
    assert VALID["password"] not in response.text

    [user] = stored_users()
    assert str(user.id) == body["id"]
    assert user.email == "ada@example.com"
    assert bcrypt.checkpw(VALID["password"].encode(), user.password_hash.encode())


@requires_database
@pytest.mark.parametrize("second_email", ["ada@example.com", "  ADA@Example.COM "])
def test_duplicate_email_is_rejected(client, second_email):
    assert client.post("/auth/register", json=VALID).status_code == 201

    response = client.post(
        "/auth/register",
        json=registration(email=second_email, display_name="Someone else"),
    )

    assert response.status_code == 409
    assert response.json() == {"detail": "An account with this email already exists."}
    assert len(stored_users()) == 1


@requires_database
def test_password_of_exactly_72_bytes_is_accepted(client):
    password = "é" * 35 + "a1"
    assert len(password.encode()) == 72

    response = client.post("/auth/register", json=registration(password=password))

    assert response.status_code == 201
    [user] = stored_users()
    assert bcrypt.checkpw(password.encode(), user.password_hash.encode())


@requires_database
def test_login_sets_an_http_only_cookie_and_returns_the_user(client):
    assert client.post("/auth/register", json=VALID).status_code == 201

    response = client.post(
        "/auth/login",
        json={"email": "  ADA@Example.COM ", "password": VALID["password"]},
    )

    assert response.status_code == 200
    assert set(response.json()) == {"id", "email", "display_name", "created_at"}
    assert response.json()["email"] == VALID["email"]
    assert VALID["password"] not in response.text
    assert "token" not in response.json()
    cookie = response.headers["set-cookie"]
    assert "session=" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert "Path=/" in cookie
    assert "Max-Age=28800" in cookie


@requires_database
@pytest.mark.parametrize(
    ("email", "password"),
    [
        ("ada@example.com", "wrong password 1"),
        ("missing@example.com", "wrong password 1"),
        ("ada@example.com", "a1" * 37),
    ],
)
def test_login_rejects_credentials_with_one_generic_error(client, email, password):
    assert client.post("/auth/register", json=VALID).status_code == 201

    response = client.post("/auth/login", json={"email": email, "password": password})

    assert response.status_code == 401
    assert response.json() == INVALID_CREDENTIALS
    assert "set-cookie" not in response.headers


@requires_database
def test_session_restores_the_authenticated_user(client):
    registration_response = client.post("/auth/register", json=VALID)
    assert registration_response.status_code == 201
    assert (
        client.post(
            "/auth/login",
            json={"email": VALID["email"], "password": VALID["password"]},
        ).status_code
        == 200
    )

    response = client.get("/auth/session")

    assert response.status_code == 200
    assert response.json() == registration_response.json()
    assert response.headers["cache-control"] == "no-store"


@requires_database
def test_session_authenticates_protected_workspace_routes(client):
    assert client.post("/auth/register", json=VALID).status_code == 201
    assert (
        client.post(
            "/auth/login",
            json={"email": VALID["email"], "password": VALID["password"]},
        ).status_code
        == 200
    )

    assert client.get("/workspaces").json() == []
    created = client.post("/workspaces", json={"name": "Ada's team"})
    assert created.status_code == 201
    assert created.json()["role"] == "owner"


@requires_database
@pytest.mark.parametrize("cookie", [None, "not-a-jwt"])
def test_session_rejects_a_missing_or_invalid_cookie(client, cookie):
    if cookie:
        client.cookies.set("session", cookie)

    response = client.get("/auth/session")

    assert response.status_code == 401
    assert response.json() == NOT_AUTHENTICATED
    assert response.headers["cache-control"] == "no-store"


@requires_database
def test_session_rejects_an_expired_cookie(client):
    user_id = uuid.UUID(client.post("/auth/register", json=VALID).json()["id"])
    expired = jwt.encode(
        {
            "sub": str(user_id),
            "iat": datetime.now(UTC) - timedelta(hours=2),
            "exp": datetime.now(UTC) - timedelta(hours=1),
            "iss": "ai-team-collab",
            "ver": 1,
        },
        SESSION_SECRET,
        algorithm="HS256",
    )
    client.cookies.set("session", expired)

    response = client.get("/auth/session")

    assert response.status_code == 401
    assert response.json() == NOT_AUTHENTICATED


@requires_database
def test_logout_clears_the_session_cookie(client):
    assert client.post("/auth/register", json=VALID).status_code == 201
    login_response = client.post(
        "/auth/login",
        json={"email": VALID["email"], "password": VALID["password"]},
    )
    assert login_response.status_code == 200
    captured_token = login_response.cookies["session"]

    response = client.post("/auth/logout")

    assert response.status_code == 204
    assert response.content == b""
    cookie = response.headers["set-cookie"]
    assert "session=" in cookie
    assert "Max-Age=0" in cookie
    assert client.get("/auth/session").status_code == 401

    client.cookies.set("session", captured_token)
    assert client.get("/auth/session").status_code == 401


def log_in(client, password: str = VALID["password"]):
    return client.post(
        "/auth/login", json={"email": VALID["email"], "password": password}
    )


@requires_database
def test_logging_in_again_after_logout_restores_access(client):
    assert client.post("/auth/register", json=VALID).status_code == 201
    assert log_in(client).status_code == 200
    assert client.post("/auth/logout").status_code == 204

    assert log_in(client).status_code == 200
    assert client.get("/auth/session").status_code == 200


@requires_database
def test_session_accepts_a_well_formed_signed_token(client):
    user_id = client.post("/auth/register", json=VALID).json()["id"]
    client.cookies.set("session", session_token(sub=user_id))

    assert client.get("/auth/session").status_code == 200


@requires_database
@pytest.mark.parametrize("missing", ["exp", "iat", "sub", "iss", "ver"])
def test_session_requires_each_signed_claim(client, missing):
    user_id = client.post("/auth/register", json=VALID).json()["id"]
    client.cookies.set("session", session_token(**{"sub": user_id, missing: DROP}))

    assert client.get("/auth/session").status_code == 401


@requires_database
@pytest.mark.parametrize(
    "token",
    [
        pytest.param(
            session_token(secret="a-different-but-long-enough-secret-x"), id="wrong-key"
        ),
        pytest.param(session_token(iss="someone-else"), id="wrong-issuer"),
        pytest.param(session_token(sub="not-a-uuid"), id="non-uuid-sub"),
        pytest.param(session_token(algorithm="none", secret=""), id="alg-none"),
    ],
)
def test_session_rejects_forged_or_malformed_tokens(client, token):
    client.post("/auth/register", json=VALID)
    client.cookies.set("session", token)

    assert client.get("/auth/session").status_code == 401


@requires_database
def test_session_rejects_a_token_for_a_deleted_user(client):
    user_id = client.post("/auth/register", json=VALID).json()["id"]
    client.cookies.set("session", session_token(sub=user_id))
    assert client.get("/auth/session").status_code == 200

    with get_engine().begin() as connection:
        connection.execute(text("DELETE FROM users"))

    assert client.get("/auth/session").status_code == 401


@requires_database
def test_missing_session_secret_keeps_cookie_requests_working(
    client_without_session_secret,
):
    client = client_without_session_secret
    client.cookies.set("session", "any-cookie-value")

    assert client.get("/health").json() == {"service": "backend", "status": "ok"}
    assert client.get("/auth/session").status_code == 401


@requires_database
def test_login_is_rate_limited_after_repeated_failures(client):
    assert client.post("/auth/register", json=VALID).status_code == 201

    for _ in range(5):
        assert log_in(client, "wrong password 1").status_code == 401

    blocked = log_in(client, "wrong password 1")
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0
    assert blocked.headers["cache-control"] == "no-store"


@requires_database
def test_a_successful_login_clears_the_login_rate_limit(client):
    assert client.post("/auth/register", json=VALID).status_code == 201

    for _ in range(4):
        assert log_in(client, "wrong password 1").status_code == 401
    assert log_in(client).status_code == 200

    # The reset restarts the window, so a fresh run of failures all return 401.
    for _ in range(4):
        assert log_in(client, "wrong password 1").status_code == 401


@requires_database
def test_register_is_rate_limited_on_repeated_conflicts(client):
    assert client.post("/auth/register", json=VALID).status_code == 201

    for _ in range(5):
        assert client.post("/auth/register", json=VALID).status_code == 409

    blocked = client.post("/auth/register", json=VALID)
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


@requires_database
def test_rate_limiting_one_email_does_not_block_another_user(client):
    # Both users share one client address, so this would fail if the limiter
    # keyed on the proxy IP by default.
    assert client.post("/auth/register", json=VALID).status_code == 201
    other = registration(email="grace@example.com", display_name="Grace Hopper")
    assert client.post("/auth/register", json=other).status_code == 201

    for _ in range(5):
        assert log_in(client, "wrong password 1").status_code == 401
    assert log_in(client, "wrong password 1").status_code == 429

    locked_out_user = client.post(
        "/auth/login", json={"email": other["email"], "password": VALID["password"]}
    )
    assert locked_out_user.status_code == 200


@requires_database
def test_login_without_a_session_secret_reports_misconfiguration(
    client_without_session_secret,
):
    client = client_without_session_secret
    assert client.post("/auth/register", json=VALID).status_code == 201

    response = log_in(client)

    assert response.status_code == 503
    assert "set-cookie" not in response.headers


@requires_database
def test_login_sets_a_secure_cookie_by_default(client_with_secure_cookies):
    client = client_with_secure_cookies
    assert client.post("/auth/register", json=VALID).status_code == 201

    response = log_in(client)

    assert response.status_code == 200
    assert "Secure" in response.headers["set-cookie"]


def test_invalid_session_cookie_secure_is_rejected(monkeypatch):
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "sometimes")

    with pytest.raises(SessionConfigurationError):
        session_cookie_secure()


@requires_database
def test_an_unknown_email_still_runs_one_bcrypt_comparison(client, monkeypatch):
    assert client.post("/auth/register", json=VALID).status_code == 201
    calls = 0
    real_checkpw = service.bcrypt.checkpw

    def counting_checkpw(password: bytes, hashed: bytes) -> bool:
        nonlocal calls
        calls += 1
        return real_checkpw(password, hashed)

    monkeypatch.setattr(service.bcrypt, "checkpw", counting_checkpw)

    response = client.post(
        "/auth/login",
        json={"email": "missing@example.com", "password": VALID["password"]},
    )

    assert response.status_code == 401
    assert calls == 1
