"""Public email recovery endpoints; no session or account identifier is trusted."""

import hashlib
from typing import Annotated

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    Response,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.features.auth.password_reset import (
    InvalidResetToken,
    change_password,
    issue_reset_token,
)
from app.features.auth.ratelimit import trust_client_ip
from app.features.auth.reset_mail import (
    MailConfigurationError,
    mail_settings,
    send_reset_mail,
)
from app.features.auth.schemas import ForgotPasswordRequest, ResetPasswordRequest
from app.features.auth.session import (
    SessionConfigurationError,
    clear_session_cookie,
    session_cookie_secure,
)


class ResetRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except RequestValidationError:
                # Pydantic errors otherwise echo the submitted password/token.
                response = JSONResponse(
                    {"detail": "Invalid reset request."}, status_code=422
                )
            except (MailConfigurationError, SessionConfigurationError):
                response = JSONResponse(
                    {"detail": "Password reset is unavailable."}, status_code=503
                )
            except InvalidResetToken:
                response = JSONResponse(
                    {"detail": "Invalid or expired reset link."}, status_code=400
                )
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
    prefix="/auth",
    tags=["auth"],
    route_class=ResetRoute,
    dependencies=[Depends(require_same_origin)],
)
DatabaseSession = Annotated[Session, Depends(get_session)]


def reserve_attempt(request: Request, scope: str, key: str) -> None:
    limiter = request.app.state.auth_limiter
    keys = [f"{scope}:{key}"]
    if trust_client_ip() and request.client is not None:
        keys.append(f"{scope}:ip:{request.client.host}")
    retry = limiter.retry_after(keys)
    if retry is not None:
        raise HTTPException(
            429,
            "Too many attempts. Try again later.",
            headers={"Retry-After": str(retry)},
        )
    # Called in async endpoints before their first await, making reservation
    # atomic within this application's single event-loop worker.
    limiter.record_failure(keys)


@router.post("/forgot-password", status_code=202)
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    tasks: BackgroundTasks,
    session: DatabaseSession,
) -> dict[str, str]:
    settings = mail_settings()
    reserve_attempt(request, "forgot-password", body.email)
    token = await run_in_threadpool(issue_reset_token, session, body.email)
    if token is not None:
        tasks.add_task(send_reset_mail, settings, body.email, token)
    return {"message": "If an account exists, a password reset link will be sent."}


@router.post("/reset-password", status_code=204)
async def reset_password(
    body: ResetPasswordRequest,
    request: Request,
    response: Response,
    session: DatabaseSession,
) -> None:
    # Token hashes avoid retaining recovery secrets in the limiter. A fresh
    # request gets its own budget; unrelated users do not share a lockout.
    reserve_attempt(
        request, "reset-password", hashlib.sha256(body.token.encode()).hexdigest()
    )
    session_cookie_secure()
    await run_in_threadpool(change_password, session, body.token, body.new_password)
    clear_session_cookie(response)
