import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.auth.models import User
from app.main import create_app


# Catches missing route, leaking password fields or querying someone else's record.
def test_profile_reads_only_logged_in_public_fields(profile_client):
    response = profile_client.get("/users/me")
    assert response.status_code == 200
    assert set(response.json()) == {
        "id",
        "email",
        "display_name",
        "avatar_url",
        "created_at",
        "updated_at",
    }
    assert response.json()["display_name"] == "Ada"
    assert response.json()["avatar_url"] is None
    assert response.headers["cache-control"] == "no-store"


# Catches non-persistence, missing trim, or accepting profile_client-selected identity.
def test_name_update_persists_own_user_only(profile_client):
    with Session(get_engine()) as session:
        other = User(
            email="bob@example.com", password_hash="unused", display_name="Bob"
        )
        session.add(other)
        session.commit()
        other_id = other.id
    response = profile_client.patch(
        "/users/me",
        json={"display_name": "  Phúc 😀  "},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 200
    assert response.json()["display_name"] == "Phúc 😀"
    assert profile_client.get("/users/me").json()["display_name"] == "Phúc 😀"
    with Session(get_engine()) as session:
        assert session.get(User, other_id).display_name == "Bob"
        assert (
            session.get(User, uuid.UUID(response.json()["id"])).display_name
            == "Phúc 😀"
        )


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"display_name": ""},
        {"display_name": "  "},
        {"display_name": None},
        {"display_name": 7},
        {"display_name": "😀" * 101},
        {"display_name": "a\x00b"},
        {"display_name": "a\nb"},
        {"display_name": "OK", "email": "change@example.com"},
        {"display_name": "OK", "id": str(uuid.uuid4())},
    ],
)
def test_invalid_name_or_extra_fields_rejected(profile_client, payload):
    assert (
        profile_client.patch(
            "/users/me", json=payload, headers={"Origin": "http://testserver"}
        ).status_code
        == 422
    )
    assert profile_client.get("/users/me").json()["display_name"] == "Ada"


@pytest.mark.parametrize(
    "origin",
    [None, "http://attacker.invalid", "http://testserver.attacker.invalid", "null"],
)
def test_profile_writes_require_trusted_origin(profile_client, origin):
    response = profile_client.patch(
        "/users/me",
        json={"display_name": "No"},
        headers={"Origin": origin} if origin else {},
    )
    assert response.status_code == 403
    assert profile_client.get("/users/me").json()["display_name"] == "Ada"


def test_frontend_proxy_preserving_public_host(profile_client):
    assert (
        profile_client.patch(
            "/users/me",
            json={"display_name": "Yes"},
            headers={"Host": "localhost:5173", "Origin": "http://localhost:5173"},
        ).status_code
        == 200
    )


def test_stale_profile_allowlist_cannot_allow_other_origin(profile_client, monkeypatch):
    monkeypatch.setenv("PROFILE_ALLOWED_ORIGINS", "http://attacker.invalid")
    assert (
        profile_client.patch(
            "/users/me",
            json={"display_name": "No"},
            headers={"Origin": "http://attacker.invalid"},
        ).status_code
        == 403
    )
    assert profile_client.get("/users/me").json()["display_name"] == "Ada"


@pytest.mark.parametrize("method", ["get", "patch"])
def test_missing_session_rejected_without_database(method):
    with TestClient(create_app()) as profile_client:
        response = profile_client.request(
            method,
            "/users/me",
            json={"display_name": "No"},
            headers={"Origin": "http://testserver", "X-User-Id": str(uuid.uuid4())},
        )
        assert response.status_code == 401
        assert response.headers["cache-control"] == "no-store"


def test_logout_revokes_profile_access(profile_client):
    profile_client.post("/auth/logout")
    assert profile_client.get("/users/me").status_code == 401


@pytest.mark.parametrize("name", ["x" * 100, "😀" * 100])
def test_unicode_boundary_accepted(profile_client, name):
    response = profile_client.patch(
        "/users/me",
        json={"display_name": name},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 200
    assert response.json()["display_name"] == name


# The domain service must remain reusable outside HTTP routes.
def test_missing_profile_is_a_domain_lookup_failure(profile_client):
    from app.features.profile.service import profile_user

    with Session(get_engine()) as session:
        with pytest.raises(LookupError):
            profile_user(session, uuid.uuid4())


@pytest.mark.parametrize(
    "character", ["\u202e", "\u202a", "\u2066", "\u2069", "\u200b"]
)
def test_spoofing_format_controls_are_rejected(profile_client, character):
    response = profile_client.patch(
        "/users/me",
        json={"display_name": f"Ada{character}Admin"},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 422
    assert profile_client.get("/users/me").json()["display_name"] == "Ada"


def test_joiners_and_real_rtl_names_remain_valid(profile_client):
    for name in ["👩\u200d💻 Ada", "علی\u200cرضا"]:
        assert (
            profile_client.patch(
                "/users/me",
                json={"display_name": name},
                headers={"Origin": "http://testserver"},
            ).status_code
            == 200
        )


def test_revoked_token_cannot_access_or_edit_profile(profile_client):
    token = profile_client.cookies.get("session")
    profile_client.post("/auth/logout")
    profile_client.cookies.set("session", token)
    assert profile_client.get("/users/me").status_code == 401
    assert (
        profile_client.patch(
            "/users/me",
            json={"display_name": "No"},
            headers={"Origin": "http://testserver"},
        ).status_code
        == 401
    )


def test_trusted_tls_proxy_and_untrusted_forwarded_scheme(profile_client):
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

    token = profile_client.cookies.get("session")
    with TestClient(
        ProxyHeadersMiddleware(create_app(), trusted_hosts=["testclient"]),
        cookies={"session": token},
    ) as proxy_client:
        response = proxy_client.patch(
            "/users/me",
            json={"display_name": "Secure"},
            headers={"Origin": "https://testserver", "X-Forwarded-Proto": "https"},
        )
        assert response.status_code == 200
    with TestClient(
        ProxyHeadersMiddleware(create_app(), trusted_hosts=["10.99.0.1"]),
        cookies={"session": token},
    ) as untrusted_client:
        assert (
            untrusted_client.patch(
                "/users/me",
                json={"display_name": "No"},
                headers={"Origin": "https://testserver", "X-Forwarded-Proto": "https"},
            ).status_code
            == 403
        )


@pytest.mark.parametrize(
    "payload,origin,status",
    [
        ({"display_name": ""}, "http://testserver", 422),
        ({"display_name": "No"}, "http://attacker.invalid", 403),
    ],
)
def test_profile_errors_disable_cache(profile_client, payload, origin, status):
    response = profile_client.patch(
        "/users/me", json=payload, headers={"Origin": origin}
    )
    assert response.status_code == status
    assert response.headers["cache-control"] == "no-store"
