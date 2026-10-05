from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.exception_handlers import (
    http_exception_handler,
    request_validation_exception_handler,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.profile.schemas import ProfileUpdate, UserProfile
from app.features.profile.service import ProfileNotFound, profile_user, update_profile


class ProfileRoute(APIRoute):
    def get_route_handler(self):
        route_handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await route_handler(request)
            except ProfileNotFound:
                response = JSONResponse(
                    {"detail": "Not authenticated."}, status_code=401
                )
            except HTTPException as error:
                response = await http_exception_handler(request, error)
            except RequestValidationError as error:
                response = await request_validation_exception_handler(request, error)
            # Keep private data out of caches, including validation/error responses.
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(
    prefix="/users/me",
    tags=["profile"],
    route_class=ProfileRoute,
    dependencies=[Depends(get_current_user)],
)
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


@router.get(
    "", response_model=UserProfile, responses={401: {"description": "No session"}}
)
def read_profile(user: CurrentUser, session: DatabaseSession) -> UserProfile:
    return UserProfile.model_validate(profile_user(session, user.id))


@router.patch(
    "",
    response_model=UserProfile,
    dependencies=[Depends(require_same_origin)],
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
