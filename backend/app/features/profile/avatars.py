"""Serialize avatar changes and compensate failed database writes."""

import logging
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.profile.cloudinary import CloudinaryStore
from app.features.profile.images import normalize_avatar
from app.features.profile.models import UserAvatar
from app.features.profile.service import profile_user

logger = logging.getLogger(__name__)


def cleanup_avatar(store: CloudinaryStore, public_id: str) -> None:
    try:
        store.destroy(public_id)
    except Exception:
        logger.warning("Avatar cleanup failed for public_id=%s", public_id)


def upload_avatar(session: Session, user_id: UUID, data: bytes) -> User:
    normalized = normalize_avatar(data)
    store = CloudinaryStore()
    public_id = f"ai-team-collab/avatars/{user_id}/{uuid4().hex}"
    user = profile_user(session, user_id, lock=True)
    previous = session.get(UserAvatar, user_id)
    old_id = previous.public_id if previous else None
    try:
        url = store.upload(public_id, normalized)
        user.avatar_url = url
        if previous is None:
            session.add(UserAvatar(user_id=user_id, public_id=public_id))
        else:
            previous.public_id = public_id
        session.commit()
    except Exception:
        session.rollback()
        # The provider may have accepted an upload whose response timed out.
        cleanup_avatar(store, public_id)
        raise
    if old_id:
        cleanup_avatar(store, old_id)
    session.refresh(user)
    return user


def remove_avatar(session: Session, user_id: UUID) -> User:
    user = profile_user(session, user_id, lock=True)
    previous = session.get(UserAvatar, user_id)
    public_id = previous.public_id if previous else None
    # Deleting an empty profile is idempotent and needs no storage credentials.
    store = CloudinaryStore() if public_id else None
    try:
        user.avatar_url = None
        if previous:
            session.delete(previous)
        session.commit()
    except Exception:
        session.rollback()
        raise
    if store and public_id:
        cleanup_avatar(store, public_id)
    session.refresh(user)
    return user
