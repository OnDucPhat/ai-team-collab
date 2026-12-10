"""Authentication request validation and public response contracts."""

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
)

PASSWORD_MIN_LENGTH = 8
# bcrypt reads at most 72 bytes and bcrypt 5 raises past that, so refuse longer ones.
PASSWORD_MAX_BYTES = 72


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


class LoginRequest(BaseModel):
    email: EmailStr
    # Cap the length so an oversized body is rejected before it reaches bcrypt.
    password: Annotated[str, Field(max_length=1024)]

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, email: str) -> str:
        return email.lower()


class RegisteredUser(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str
    created_at: datetime


class ForgotPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, email: str) -> str:
        return email.lower()


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{43}$", max_length=43)]
    new_password: Annotated[str, Field(min_length=PASSWORD_MIN_LENGTH)]

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, password: str) -> str:
        return RegisterRequest.require_letter_digit_and_bcrypt_length(password)


class ErrorResponse(BaseModel):
    detail: str
