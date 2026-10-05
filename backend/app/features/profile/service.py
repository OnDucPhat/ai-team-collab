from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User


class ProfileNotFound(LookupError):
    pass


def profile_user(session: Session, user_id: UUID, *, lock: bool = False) -> User:
    query = select(User).where(User.id == user_id)
    if lock:
        query = query.with_for_update()
    user = session.scalar(query)
    if user is None:
        raise ProfileNotFound("Profile does not exist.")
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
