"""Expiring single-use reset links and transactional password replacement."""

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.features.auth.models import PasswordResetToken, User
from app.features.auth.service import hash_password


class InvalidResetToken(Exception):
    pass


def issue_reset_token(session: Session, email: str) -> str | None:
    user = session.scalar(select(User).where(User.email == email).with_for_update())
    if user is None:
        return None
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    stored = session.get(PasswordResetToken, user.id)
    if stored is None:
        stored = PasswordResetToken(user_id=user.id)
        session.add(stored)
    stored.token_hash = digest
    stored.expires_at = datetime.now(UTC) + timedelta(minutes=30)
    session.commit()
    return token


def change_password(session: Session, token: str, new_password: str) -> None:
    digest = hashlib.sha256(token.encode()).hexdigest()
    user_id = session.scalar(
        select(PasswordResetToken.user_id).where(
            PasswordResetToken.token_hash == digest
        )
    )
    if user_id is None:
        raise InvalidResetToken
    # Requests and consumers lock the user first. Re-read the link after that
    # lock so two consumers cannot reuse it or race a replacement request.
    user = session.scalar(select(User).where(User.id == user_id).with_for_update())
    stored = session.scalar(
        select(PasswordResetToken).where(PasswordResetToken.user_id == user_id)
    )
    if (
        user is None
        or stored is None
        or stored.token_hash != digest
        or stored.expires_at <= datetime.now(UTC)
    ):
        raise InvalidResetToken
    user.password_hash = hash_password(new_password)
    user.session_version += 1
    session.execute(
        delete(PasswordResetToken).where(PasswordResetToken.user_id == user_id)
    )
    session.commit()
