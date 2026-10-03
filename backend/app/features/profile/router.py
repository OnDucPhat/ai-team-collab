"""Profile routes using the existing verified session identity."""

import os
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.profile.schemas import ProfileUpdate, UserProfile
from app.features.profile.service import profile_user, update_profile

router = APIRouter(prefix="/users/me", tags=["profile"])
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


def require_profile_origin(request: Request, user: CurrentUser) -> None:
    allowed = {
        origin.strip()
        for origin in os.environ.get("PROFILE_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    }
    allowed.add(str(request.base_url).rstrip("/"))
    if request.headers.get("origin") not in allowed:
        raise HTTPException(403, "This origin cannot change your profile.")


@router.get(
    "", response_model=UserProfile, responses={401: {"description": "No session"}}
)
def read_profile(user: CurrentUser, session: DatabaseSession) -> UserProfile:
    return UserProfile.model_validate(profile_user(session, user.id))


@router.patch(
    "",
    response_model=UserProfile,
    dependencies=[Depends(require_profile_origin)],
    responses={
        401: {"description": "No session"},
        403: {"description": "Untrusted origin"},
    },
)
def edit_profile(
    body: ProfileUpdate, user: CurrentUser, session: DatabaseSession
) -> UserProfile:
    return UserProfile.model_validate(
        update_profile(session, user.id, body.display_name)
    )
