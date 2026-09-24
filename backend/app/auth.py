"""Account registration (Story 1.1). Login and tokens arrive with Story 1.2."""

import uuid
from datetime import datetime
from typing import Annotated

import bcrypt
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_session
from app.models import User

router = APIRouter(prefix="/auth", tags=["auth"])

PASSWORD_MIN_LENGTH = 8
# bcrypt reads at most 72 bytes and bcrypt 5 raises past that, so refuse longer ones.
PASSWORD_MAX_BYTES = 72
DUPLICATE_EMAIL = "An account with this email already exists."


class RegisterRequest(BaseModel):
    # EmailStr trims, caps the address at 254 characters, and lowercases the domain.
    email: EmailStr
    password: Annotated[str, Field(min_length=PASSWORD_MIN_LENGTH)]
    display_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, email: str) -> str:
        # users.email has CHECK (email = lower(email)), so the unique key ignores case.
        return email.lower()

    @field_validator("password")
    @classmethod
    def require_letter_digit_and_bcrypt_length(cls, password: str) -> str:
        if len(password.encode()) > PASSWORD_MAX_BYTES:
            raise ValueError(
                f"Password must be at most {PASSWORD_MAX_BYTES} bytes in UTF-8"
            )
        if not any(c.isalpha() for c in password) or not any(
            c.isdecimal() for c in password
        ):
            raise ValueError("Password must contain at least one letter and one digit")
        return password


class RegisteredUser(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str
    created_at: datetime


class ErrorResponse(BaseModel):
    detail: str


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def _violated_constraint(error: IntegrityError) -> str | None:
    diag = getattr(error.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=RegisteredUser,
    responses={
        status.HTTP_409_CONFLICT: {
            "model": ErrorResponse,
            "description": "The email is already registered",
        }
    },
)
def register(
    body: RegisterRequest, session: Annotated[Session, Depends(get_session)]
) -> RegisteredUser:
    """Create an account. The password is stored only as a bcrypt hash."""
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
            raise HTTPException(status.HTTP_409_CONFLICT, DUPLICATE_EMAIL) from None
        raise
    session.refresh(user)
    return RegisteredUser.model_validate(user)
