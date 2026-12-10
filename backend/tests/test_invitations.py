import smtplib
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.auth.models import User
from app.features.auth.session import create_session_token
from app.features.workspaces.models import WorkspaceMember

ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def invites(profile_client, monkeypatch):
    for key, value in {
        "SMTP_HOST": "localhost",
        "SMTP_PORT": "1025",
        "SMTP_SECURITY": "none",
        "SMTP_FROM": "team@example.com",
        "FRONTEND_URL": "http://localhost:5173",
    }.items():
        monkeypatch.setenv(key, value)
    messages = []

    class SMTP:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def send_message(self, message):
            messages.append(message)

    monkeypatch.setattr(smtplib, "SMTP", SMTP)
    workspace = profile_client.post("/workspaces", json={"name": "Team"}).json()
    return profile_client, workspace["id"], messages


def recipient(client, email="guest@example.com"):
    with Session(get_engine()) as session:
        user = User(email=email, display_name="Guest", password_hash="unused")
        session.add(user)
        session.commit()
        user_id = user.id
        version = user.session_version
    client.cookies.clear()
    client.cookies.set("session", create_session_token(user_id, version))
    return user_id


def issue(client, workspace_id, email="guest@example.com", **extra):
    return client.post(
        f"/workspaces/{workspace_id}/invitations",
        json={"email": email, **extra},
        headers=ORIGIN,
    )


def token(messages):
    return messages[-1].get_content().split("#token=")[1].split()[0]


def accept(client, value):
    return client.post(
        "/workspaces/invitations/accept", json={"token": value}, headers=ORIGIN
    )


def test_invite_accept_and_member_management_flow(invites):
    client, workspace_id, messages = invites
    response = issue(client, workspace_id, " Guest@Example.com ")
    assert response.status_code == 202
    assert response.headers["cache-control"] == "no-store"
    secret = token(messages)
    assert secret not in response.text
    guest = recipient(client)
    assert accept(client, secret).status_code == 200
    assert client.get("/workspaces").json()[0]["role"] == "member"
    assert client.get(f"/workspaces/{workspace_id}/members").status_code == 200
    assert accept(client, secret).status_code == 400
    assert (
        client.delete(
            f"/workspaces/{workspace_id}/members/me", headers=ORIGIN
        ).status_code
        == 204
    )
    assert accept(client, secret).status_code == 400
    with Session(get_engine()) as session:
        assert session.get(WorkspaceMember, (uuid.UUID(workspace_id), guest)) is None


@pytest.mark.parametrize(
    "role,expected", [("owner", 202), ("admin", 202), ("member", 403), (None, 404)]
)
def test_invite_permissions(invites, role, expected):
    client, workspace_id, messages = invites
    actor = recipient(client, "actor@example.com")
    if role:
        with Session(get_engine()) as session:
            session.add(
                WorkspaceMember(
                    workspace_id=uuid.UUID(workspace_id), user_id=actor, role=role
                )
            )
            session.commit()
    assert issue(client, workspace_id).status_code == expected
    assert len(messages) == (expected == 202)


def test_duplicate_and_existing_member_rejected(invites):
    client, workspace_id, messages = invites
    assert issue(client, workspace_id, "ada@example.com").status_code == 409
    assert issue(client, workspace_id).status_code == 202
    assert issue(client, workspace_id, "GUEST@example.com").status_code == 409
    assert len(messages) == 1


def test_token_requires_matching_account_and_is_hashed(invites):
    from app.features.workspaces.invitation_models import Invitation

    client, workspace_id, messages = invites
    assert issue(client, workspace_id).status_code == 202
    secret = token(messages)
    assert accept(client, secret).status_code == 403
    with Session(get_engine()) as session:
        invitation = session.scalar(select(Invitation))
        assert invitation.token_hash != secret
        assert len(invitation.token_hash) == 64
        assert invitation.status == "pending"
    recipient(client)
    assert accept(client, secret).status_code == 200


def test_expiry_and_reinvitation(invites):
    from app.features.workspaces.invitation_models import Invitation

    client, workspace_id, messages = invites
    assert issue(client, workspace_id).status_code == 202
    old = token(messages)
    with Session(get_engine()) as session:
        session.scalar(select(Invitation)).expires_at = datetime.now(UTC) - timedelta(
            seconds=1
        )
        session.commit()
    assert accept(client, old).status_code == 400
    assert issue(client, workspace_id).status_code == 202
    recipient(client)
    assert accept(client, old).status_code == 400
    assert accept(client, token(messages)).status_code == 200


def test_origin_auth_validation_and_unconfigured_mail(invites, monkeypatch):
    client, workspace_id, messages = invites
    endpoint = f"/workspaces/{workspace_id}/invitations"
    assert client.post(endpoint, json={"email": "guest@example.com"}).status_code == 403
    assert issue(client, workspace_id, role="owner").status_code == 422
    assert issue(client, workspace_id, "invalid").status_code == 422
    monkeypatch.delenv("SMTP_HOST")
    assert issue(client, workspace_id).status_code == 503
    client.cookies.clear()
    assert issue(client, workspace_id).status_code == 401
    assert accept(client, "x" * 43).status_code == 401
    assert not messages


def test_concurrent_accept_consumes_token_once(invites):
    from app.features.workspaces.invitations_service import (
        InvalidInvitation,
        accept_invitation,
    )

    client, workspace_id, messages = invites
    issue(client, workspace_id)
    actor = recipient(client)
    secret = token(messages)
    barrier = Barrier(2)

    def attempt():
        with Session(get_engine()) as session:
            barrier.wait(timeout=5)
            try:
                return accept_invitation(session, actor, secret).role
            except InvalidInvitation:
                return "used"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: attempt(), range(2)))
    assert sorted(results) == ["member", "used"]


def test_concurrent_invites_keep_one_pending(invites):
    from app.features.workspaces.invitations_service import (
        InvitationConflict,
        issue_invitation,
    )

    client, workspace_id, _ = invites
    actor = uuid.UUID(client.get("/auth/session").json()["id"])
    barrier = Barrier(2)

    def attempt():
        with Session(get_engine()) as session:
            barrier.wait(timeout=5)
            try:
                issue_invitation(
                    session, uuid.UUID(workspace_id), actor, "guest@example.com"
                )
                return "created"
            except InvitationConflict:
                return "duplicate"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: attempt(), range(2)))
    assert sorted(results) == ["created", "duplicate"]


def test_accept_rolls_back_both_membership_and_token(invites, monkeypatch):
    from app.features.workspaces.invitation_models import Invitation
    from app.features.workspaces.invitations_service import accept_invitation

    client, workspace_id, messages = invites
    issue(client, workspace_id)
    actor = recipient(client)
    with Session(get_engine()) as session:

        def fail():
            raise RuntimeError("commit failed")

        monkeypatch.setattr(session, "commit", fail)
        with pytest.raises(RuntimeError):
            accept_invitation(session, actor, token(messages))
        assert not session.in_transaction()
    with Session(get_engine()) as session:
        assert session.get(WorkspaceMember, (uuid.UUID(workspace_id), actor)) is None
        assert session.scalar(select(Invitation)).status == "pending"


def test_workspace_deletion_cascades_invitation(invites):
    from app.features.workspaces.invitation_models import Invitation

    client, workspace_id, messages = invites
    issue(client, workspace_id)
    secret = token(messages)
    assert (
        client.delete(f"/workspaces/{workspace_id}", headers=ORIGIN).status_code == 204
    )
    recipient(client)
    assert accept(client, secret).status_code == 400
    with Session(get_engine()) as session:
        assert session.scalar(select(Invitation)) is None


def test_invitation_validation_never_echoes_secret_and_is_not_cached(invites):
    client, _, _ = invites
    response = client.post(
        "/workspaces/invitations/accept",
        json={"token": "private-secret", "role": "owner"},
        headers=ORIGIN,
    )
    assert response.status_code == 422
    assert "private-secret" not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_invitation_attempts_are_rate_limited(invites):
    client, workspace_id, _ = invites
    for i in range(5):
        assert issue(client, workspace_id, f"guest{i}@example.com").status_code == 202
    response = issue(client, workspace_id, "last@example.com")
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) > 0


def test_explicit_resend_replaces_old_link(invites):
    client, workspace_id, messages = invites
    assert issue(client, workspace_id).status_code == 202
    old = token(messages)
    assert issue(client, workspace_id, resend=True).status_code == 202
    recipient(client)
    assert accept(client, old).status_code == 400
    assert accept(client, token(messages)).status_code == 200


def test_invited_member_can_be_promoted_and_removed(invites):
    client, workspace_id, messages = invites
    owner_cookie = client.cookies.get("session")
    assert issue(client, workspace_id).status_code == 202
    guest = recipient(client)
    guest_cookie = client.cookies.get("session")
    assert accept(client, token(messages)).status_code == 200
    client.cookies.clear()
    client.cookies.set("session", owner_cookie)
    member_path = f"/workspaces/{workspace_id}/members/{guest}"
    assert (
        client.patch(member_path, json={"role": "admin"}, headers=ORIGIN).status_code
        == 200
    )
    assert client.delete(member_path, headers=ORIGIN).status_code == 204
    client.cookies.clear()
    client.cookies.set("session", guest_cookie)
    assert client.get("/workspaces").json() == []
    assert client.get(f"/workspaces/{workspace_id}/members").status_code == 404
    assert accept(client, token(messages)).status_code == 400


def test_smtp_failure_is_private_and_can_be_retried(invites, monkeypatch, caplog):
    client, workspace_id, messages = invites
    transport = smtplib.SMTP

    def fail(*args, **kwargs):
        raise smtplib.SMTPException("private provider response")

    monkeypatch.setattr(smtplib, "SMTP", fail)
    assert issue(client, workspace_id).status_code == 202
    assert "private provider response" not in caplog.text
    assert "guest@example.com" not in caplog.text
    monkeypatch.setattr(smtplib, "SMTP", transport)
    assert issue(client, workspace_id, resend=True).status_code == 202
    recipient(client)
    assert accept(client, token(messages)).status_code == 200
