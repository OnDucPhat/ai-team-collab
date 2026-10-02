"""Integration boundary for the separately developed authentication middleware."""

from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException, Request, status


@dataclass(frozen=True)
class AuthenticatedUser:
    id: UUID


def get_current_user(request: Request) -> AuthenticatedUser:
    """Read verified server-side identity; fail closed until auth is integrated.

    After verifying the session JWT and user existence, authentication middleware
    must assign request.state.current_user = AuthenticatedUser(id=user.id).
    Never populate this value from an unverified cookie, header, or request body.
    """
    user = getattr(request.state, "current_user", None)
    if not isinstance(user, AuthenticatedUser):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required.")
    return user
