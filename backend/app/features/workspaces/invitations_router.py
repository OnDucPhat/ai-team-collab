from email.message import EmailMessage
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.reset_mail import (
    MailConfigurationError,
    mail_settings,
    send_mail,
)
from app.features.auth.reset_router import reserve_attempt
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound
from app.features.workspaces.invitations_service import (
    InvalidInvitation,
    InvitationConflict,
    InvitationEmailMismatch,
    accept_invitation,
    issue_invitation,
)
from app.features.workspaces.schemas import WorkspaceResponse


class InviteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    resend: bool = Field(default=False, strict=True)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.lower()


class AcceptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: Annotated[
        str, Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")
    ]


class InvitationRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except RequestValidationError:
                response = JSONResponse(
                    {"detail": "Invalid invitation request."}, status_code=422
                )
            except (
                WorkspaceNotFound,
                WorkspaceForbidden,
                InvitationConflict,
                InvalidInvitation,
                InvitationEmailMismatch,
                MailConfigurationError,
            ) as error:
                code, message = {
                    WorkspaceNotFound: (404, "Workspace not found."),
                    WorkspaceForbidden: (403, "Insufficient workspace permissions."),
                    InvitationConflict: (
                        409,
                        "Already a member or a pending invitation exists.",
                    ),
                    InvalidInvitation: (
                        400,
                        "Invalid, expired or already used invitation.",
                    ),
                    InvitationEmailMismatch: (
                        403,
                        "Sign in with the invited email address.",
                    ),
                    MailConfigurationError: (503, "Invitation email is unavailable."),
                }[type(error)]
                response = JSONResponse({"detail": message}, status_code=code)
            except HTTPException as error:
                response = JSONResponse(
                    {"detail": error.detail},
                    status_code=error.status_code,
                    headers=error.headers,
                )
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(
    prefix="/workspaces",
    tags=["invitations"],
    route_class=InvitationRoute,
    dependencies=[Depends(get_current_user), Depends(require_same_origin)],
)
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


@router.post("/invitations/accept", response_model=WorkspaceResponse)
async def accept(
    body: AcceptRequest, user: CurrentUser, request: Request, session: DatabaseSession
) -> WorkspaceResponse:
    reserve_attempt(request, "accept-invitation", str(user.id))
    return await run_in_threadpool(accept_invitation, session, user.id, body.token)


@router.post("/{workspace_id}/invitations", status_code=202)
async def invite(
    workspace_id: UUID,
    body: InviteRequest,
    user: CurrentUser,
    request: Request,
    tasks: BackgroundTasks,
    session: DatabaseSession,
) -> dict[str, str]:
    settings = mail_settings()
    reserve_attempt(request, "send-invitation", str(user.id))
    token = await run_in_threadpool(
        issue_invitation, session, workspace_id, user.id, body.email, body.resend
    )
    message = EmailMessage()
    message["Subject"] = "You are invited to a 6Agents workspace"
    message["From"] = settings.sender
    message["To"] = body.email
    message.set_content(
        "You have been invited to join a 6Agents workspace as a member.\n\n"
        f"{settings.frontend_url}/accept-invitation#token={token}\n\n"
        "This link expires in 7 days and can be used once. Sign in or register "
        "with this email address, then return to this link to accept.\n"
        "If you were not expecting this invitation, you can ignore it.\n"
    )
    tasks.add_task(send_mail, settings, message)
    return {"message": "Invitation queued for email delivery."}
