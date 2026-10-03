"""Account operations scoped to the verified request identity."""

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User


def profile_user(session: Session, user_id: UUID, *, lock: bool = False) -> User:
    query = select(User).where(User.id == user_id)
    if lock:
        query = query.with_for_update()
    user = session.scalar(query)
    if user is None:
        raise HTTPException(401, "Not authenticated.")
    return user


def update_profile(session: Session, user_id: UUID, display_name: str) -> User:
    user = profile_user(session, user_id, lock=True)
    try:
        user.display_name = display_name
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(user)
    return user
