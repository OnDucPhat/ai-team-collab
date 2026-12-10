"""JWT creation, cookie settings, and verified request identity."""

import logging
import os
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

import jwt
from jwt import InvalidTokenError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import Response

from app.core.database import get_engine
from app.core.identity import AuthenticatedUser
from app.features.auth.models import User

logger = logging.getLogger(__name__)

SESSION_COOKIE = "session"
SESSION_TTL_SECONDS = 8 * 60 * 60
SESSION_ALGORITHM = "HS256"
SESSION_ISSUER = "ai-team-collab"
REQUIRED_CLAIMS = ["exp", "iat", "sub", "iss", "ver"]
CallNext = Callable[[Request], Awaitable[Response]]


class SessionConfigurationError(RuntimeError):
    """The server lacks the configuration needed to verify or issue sessions."""


def session_secret() -> str:
    secret = os.environ.get("SESSION_SECRET", "")
    if len(secret.encode()) < 32:
        raise SessionConfigurationError(
            "SESSION_SECRET must be set to at least 32 bytes."
        )
    return secret


def session_cookie_secure() -> bool:
    configured = os.environ.get("SESSION_COOKIE_SECURE", "true").lower()
    if configured not in {"true", "false"}:
        raise SessionConfigurationError(
            "SESSION_COOKIE_SECURE must be 'true' or 'false'."
        )
    return configured == "true"


def create_session_token(user_id: uuid.UUID, session_version: int) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": str(user_id),
            "iat": now,
            "exp": now + timedelta(seconds=SESSION_TTL_SECONDS),
            "iss": SESSION_ISSUER,
            "ver": session_version,
        },
        session_secret(),
        algorithm=SESSION_ALGORITHM,
    )


def session_claims(token: str) -> tuple[uuid.UUID, int]:
    payload = jwt.decode(
        token,
        session_secret(),
        algorithms=[SESSION_ALGORITHM],
        issuer=SESSION_ISSUER,
        options={"require": REQUIRED_CLAIMS},
    )
    subject = payload.get("sub")
    if not isinstance(subject, str):
        raise InvalidTokenError("Session subject is missing.")
    try:
        user_id = uuid.UUID(subject)
    except ValueError as error:
        raise InvalidTokenError("Session subject is invalid.") from error
    version = payload.get("ver")
    if not isinstance(version, int) or isinstance(version, bool):
        raise InvalidTokenError("Session version is missing.")
    return user_id, version


def set_session_cookie(
    response: Response, user_id: uuid.UUID, session_version: int
) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_session_token(user_id, session_version),
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=session_cookie_secure(),
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE,
        path="/",
        secure=session_cookie_secure(),
        httponly=True,
        samesite="lax",
    )


def _verified_identity(
    user_id: uuid.UUID, session_version: int
) -> AuthenticatedUser | None:
    with Session(get_engine()) as session:
        user = session.get(User, user_id)
        if user is None or user.session_version != session_version:
            return None
    return AuthenticatedUser(id=user_id)


def verify_session_token(token: str) -> AuthenticatedUser | None:
    """Apply the REST session checks to a long-lived connection's current token."""
    user_id, version = session_claims(token)
    return _verified_identity(user_id, version)


async def session_identity_middleware(
    request: Request, call_next: CallNext
) -> Response:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        try:
            user_id, session_version = session_claims(token)
        except SessionConfigurationError:
            logger.warning(
                "SESSION_SECRET is not configured; "
                "treating the request as unauthenticated."
            )
        except InvalidTokenError:
            pass
        else:
            try:
                identity = await run_in_threadpool(
                    _verified_identity, user_id, session_version
                )
            except SQLAlchemyError:
                logger.warning(
                    "Could not verify the session because the database is "
                    "unavailable; treating the request as unauthenticated.",
                    exc_info=True,
                )
            else:
                if identity is not None:
                    request.state.current_user = identity
    return await call_next(request)
