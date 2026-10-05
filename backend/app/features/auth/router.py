"""Registration, login, and session HTTP endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.auth.ratelimit import RateLimiter
from app.features.auth.schemas import (
    ErrorResponse,
    LoginRequest,
    RegisteredUser,
    RegisterRequest,
)
from app.features.auth.service import (
    DuplicateEmailError,
    authenticate_user,
    register_user,
)
from app.features.auth.session import clear_session_cookie, set_session_cookie

router = APIRouter(prefix="/auth", tags=["auth"])
DatabaseSession = Annotated[Session, Depends(get_session)]
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]


def _auth_limiter(request: Request) -> RateLimiter:
    return request.app.state.auth_limiter


def _throttle_keys(request: Request, scope: str, email: str) -> list[str]:
    client = request.client.host if request.client else "unknown"
    return [f"{scope}:ip:{client}", f"{scope}:email:{email}"]


def _reject_when_throttled(limiter: RateLimiter, keys: list[str]) -> None:
    retry_after = limiter.retry_after(keys)
    if retry_after is not None:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many attempts. Try again later.",
            headers={"Retry-After": str(retry_after), "Cache-Control": "no-store"},
        )


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=RegisteredUser,
    responses={
        409: {"model": ErrorResponse, "description": "Email already registered"},
        429: {"model": ErrorResponse, "description": "Too many attempts"},
    },
)
def register(
    body: RegisterRequest, request: Request, session: DatabaseSession
) -> RegisteredUser:
    limiter = _auth_limiter(request)
    keys = _throttle_keys(request, "register", body.email)
    _reject_when_throttled(limiter, keys)
    try:
        user = register_user(session, body)
    except DuplicateEmailError:
        # A 409 confirms the email exists, so throttle it like a failed login.
        limiter.record_failure(keys)
        raise HTTPException(
            status.HTTP_409_CONFLICT, "An account with this email already exists."
        ) from None
    return RegisteredUser.model_validate(user)


@router.post(
    "/login",
    response_model=RegisteredUser,
    responses={
        status.HTTP_401_UNAUTHORIZED: {
            "model": ErrorResponse,
            "description": "The email or password is incorrect",
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "model": ErrorResponse,
            "description": "Too many attempts",
        },
    },
)
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    session: DatabaseSession,
) -> RegisteredUser:
    limiter = _auth_limiter(request)
    keys = _throttle_keys(request, "login", body.email)
    # Reject before bcrypt runs, so guessing cannot also exhaust CPU.
    _reject_when_throttled(limiter, keys)
    user = authenticate_user(session, body)
    if user is None:
        limiter.record_failure(keys)
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Incorrect email or password."
        )
    limiter.reset(keys)
    set_session_cookie(response, user.id, user.session_version)
    response.headers["Cache-Control"] = "no-store"
    return RegisteredUser.model_validate(user)


@router.get(
    "/session",
    response_model=RegisteredUser,
    responses={
        status.HTTP_401_UNAUTHORIZED: {
            "model": ErrorResponse,
            "description": "The session is missing, invalid, or expired",
        }
    },
)
def session_user(
    response: Response, user: CurrentUser, session: DatabaseSession
) -> RegisteredUser:
    response.headers["Cache-Control"] = "no-store"
    stored_user = session.get(User, user.id)
    if stored_user is None:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Not authenticated.",
            headers={"Cache-Control": "no-store"},
        )
    return RegisteredUser.model_validate(stored_user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, session: DatabaseSession) -> None:
    # Bump session_version so any copy of the current token stops verifying.
    identity = getattr(request.state, "current_user", None)
    if isinstance(identity, AuthenticatedUser):
        user = session.get(User, identity.id)
        if user is not None:
            user.session_version += 1
            session.commit()
    clear_session_cookie(response)
    response.headers["Cache-Control"] = "no-store"
