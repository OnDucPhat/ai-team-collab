"""Account registration HTTP endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import get_session
from app.features.auth.schemas import ErrorResponse, RegisteredUser, RegisterRequest
from app.features.auth.service import DuplicateEmailError, register_user

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=RegisteredUser,
    responses={
        409: {"model": ErrorResponse, "description": "Email already registered"}
    },
)
def register(
    body: RegisterRequest, session: Annotated[Session, Depends(get_session)]
) -> RegisteredUser:
    try:
        user = register_user(session, body)
    except DuplicateEmailError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "An account with this email already exists."
        ) from None
    return RegisteredUser.model_validate(user)
