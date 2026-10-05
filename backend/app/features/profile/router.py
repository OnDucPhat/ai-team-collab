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
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.profile.avatars import remove_avatar, upload_avatar
from app.features.profile.images import read_avatar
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


async def require_avatar_budget(request: Request, user: CurrentUser) -> None:
    limiter = request.app.state.avatar_limiter
    keys = [f"avatar:user:{user.id}"]
    # No await between check/record: requests on this worker cannot interleave here.
    retry_after = limiter.retry_after(keys)
    if retry_after is not None:
        raise HTTPException(
            429,
            "Too many photo uploads. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )
    # Count rejected files too, before parsing and decoding spend resources.
    limiter.record_failure(keys)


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


@router.post(
    "/avatar",
    response_model=UserProfile,
    dependencies=[Depends(require_same_origin), Depends(require_avatar_budget)],
    responses={
        401: {"description": "No session"},
        403: {"description": "Untrusted origin"},
        413: {"description": "Image too large"},
        429: {"description": "Too many uploads"},
        422: {"description": "Invalid image"},
        502: {"description": "Storage failure"},
        503: {"description": "Storage not configured"},
    },
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload_profile_avatar(
    request: Request, user: CurrentUser, session: DatabaseSession
) -> UserProfile:
    data = await read_avatar(request)
    saved = await run_in_threadpool(upload_avatar, session, user.id, data)
    return UserProfile.model_validate(saved)


@router.delete(
    "/avatar",
    response_model=UserProfile,
    dependencies=[Depends(require_same_origin)],
    responses={
        401: {"description": "No session"},
        403: {"description": "Untrusted origin"},
        503: {"description": "Storage not configured"},
    },
)
def delete_profile_avatar(user: CurrentUser, session: DatabaseSession) -> UserProfile:
    return UserProfile.model_validate(remove_avatar(session, user.id))
