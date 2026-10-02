"""JWT creation, cookie settings, and verified request identity."""

import os
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

import jwt
from jwt import InvalidTokenError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import Response

from app.core.database import get_engine
from app.core.identity import AuthenticatedUser
from app.features.auth.models import User

SESSION_COOKIE = "session"
SESSION_TTL_SECONDS = 8 * 60 * 60
SESSION_ALGORITHM = "HS256"
SESSION_ISSUER = "ai-team-collab"
CallNext = Callable[[Request], Awaitable[Response]]


def session_secret() -> str:
    secret = os.environ.get("SESSION_SECRET", "")
    if len(secret.encode()) < 32:
        raise RuntimeError("SESSION_SECRET must be set to at least 32 bytes.")
    return secret


def session_cookie_secure() -> bool:
    configured = os.environ.get("SESSION_COOKIE_SECURE", "true").lower()
    if configured not in {"true", "false"}:
        raise RuntimeError("SESSION_COOKIE_SECURE must be 'true' or 'false'.")
    return configured == "true"


def create_session_token(user_id: uuid.UUID) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": str(user_id),
            "iat": now,
            "exp": now + timedelta(seconds=SESSION_TTL_SECONDS),
            "iss": SESSION_ISSUER,
        },
        session_secret(),
        algorithm=SESSION_ALGORITHM,
    )


def session_user_id(token: str) -> uuid.UUID:
    payload = jwt.decode(
        token,
        session_secret(),
        algorithms=[SESSION_ALGORITHM],
        issuer=SESSION_ISSUER,
    )
    subject = payload.get("sub")
    if not isinstance(subject, str):
        raise InvalidTokenError("Session subject is missing.")
    try:
        return uuid.UUID(subject)
    except ValueError as error:
        raise InvalidTokenError("Session subject is invalid.") from error


def set_session_cookie(response: Response, user_id: uuid.UUID) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_session_token(user_id),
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


def _verified_identity(user_id: uuid.UUID) -> AuthenticatedUser | None:
    with Session(get_engine()) as session:
        if session.get(User, user_id) is None:
            return None
    return AuthenticatedUser(id=user_id)


async def session_identity_middleware(
    request: Request, call_next: CallNext
) -> Response:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        try:
            user_id = session_user_id(token)
        except InvalidTokenError:
            pass
        else:
            identity = await run_in_threadpool(_verified_identity, user_id)
            if identity is not None:
                request.state.current_user = identity
    return await call_next(request)
