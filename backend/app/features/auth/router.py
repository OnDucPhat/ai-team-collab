"""Registration, login, and session HTTP endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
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


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=RegisteredUser,
    responses={
        409: {"model": ErrorResponse, "description": "Email already registered"}
    },
)
def register(body: RegisterRequest, session: DatabaseSession) -> RegisteredUser:
    try:
        user = register_user(session, body)
    except DuplicateEmailError:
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
        }
    },
)
def login(
    body: LoginRequest, response: Response, session: DatabaseSession
) -> RegisteredUser:
    user = authenticate_user(session, body)
    if user is None:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Incorrect email or password."
        )
    set_session_cookie(response, user.id)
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
def logout(response: Response) -> None:
    clear_session_cookie(response)
    response.headers["Cache-Control"] = "no-store"
