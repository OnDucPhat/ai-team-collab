import logging
from uuid import UUID, uuid4

from fastapi import HTTPException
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


def cleanup_failed_commit(
    session: Session, user_id: UUID, store: CloudinaryStore, public_id: str
) -> None:
    # A lost commit acknowledgement can still mean the asset is referenced.
    try:
        with Session(session.get_bind()) as verification:
            # Wait for any pending commit before deciding whether cleanup is safe.
            profile_user(verification, user_id, lock=True)
            avatar = verification.get(UserAvatar, user_id)
            if avatar is None or avatar.public_id != public_id:
                cleanup_avatar(store, public_id)
    except Exception:
        logger.warning("Avatar cleanup deferred for public_id=%s", public_id)


def upload_avatar(session: Session, user_id: UUID, data: bytes) -> User:
    normalized = normalize_avatar(data)
    store = CloudinaryStore()
    public_id = f"ai-team-collab/avatars/{uuid4().hex}"
    old_id = None
    commit_started = False
    try:
        url = store.upload(public_id, normalized)
        user = profile_user(session, user_id, lock=True)
        previous = session.get(UserAvatar, user_id)
        old_id = previous.public_id if previous else None
        user.avatar_url = url
        if previous is None:
            session.add(UserAvatar(user_id=user_id, public_id=public_id))
        else:
            previous.public_id = public_id
        commit_started = True
        session.commit()
    except Exception:
        session.rollback()
        if commit_started:
            cleanup_failed_commit(session, user_id, store, public_id)
        else:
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
    store = None
    if public_id:
        try:
            store = CloudinaryStore()
        except HTTPException as error:
            if error.status_code != 503:
                raise
    try:
        user.avatar_url = None
        if previous:
            session.delete(previous)
        session.commit()
    except Exception:
        session.rollback()
        raise
    if public_id:
        if store:
            cleanup_avatar(store, public_id)
        else:
            logger.warning("Avatar cleanup deferred for public_id=%s", public_id)
    session.refresh(user)
    return user
