"""Account persistence and credential verification."""

import bcrypt
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.auth.schemas import (
    PASSWORD_MAX_BYTES,
    LoginRequest,
    RegisterRequest,
)

# Shared so the unknown-email dummy hash and real hashes always cost the same,
# keeping the timing of an unknown email equal to a wrong password.
BCRYPT_ROUNDS = 12
# An unknown email still takes a bcrypt comparison, reducing enumeration signal.
DUMMY_PASSWORD_HASH = bcrypt.hashpw(
    b"not a real account password 1", bcrypt.gensalt(BCRYPT_ROUNDS)
)


class DuplicateEmailError(Exception):
    pass


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(BCRYPT_ROUNDS)).decode()


def _violated_constraint(error: IntegrityError) -> str | None:
    diag = getattr(error.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


def register_user(session: Session, body: RegisterRequest) -> User:
    user = User(
        email=body.email,
        password_hash=hash_password(body.password),
        display_name=body.display_name,
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        if _violated_constraint(error) == "uq_users_email":
            raise DuplicateEmailError from error
        raise
    session.refresh(user)
    return user


def authenticate_user(session: Session, body: LoginRequest) -> User | None:
    user = session.scalar(select(User).where(User.email == body.email))
    password = body.password.encode()
    comparable_password = password if len(password) <= PASSWORD_MAX_BYTES else b""
    password_hash = (
        user.password_hash.encode() if user is not None else DUMMY_PASSWORD_HASH
    )
    password_matches = bcrypt.checkpw(comparable_password, password_hash)
    if user is None or len(password) > PASSWORD_MAX_BYTES or not password_matches:
        return None
    return user
