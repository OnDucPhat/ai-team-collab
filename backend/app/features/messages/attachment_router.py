import asyncio
from threading import BoundedSemaphore
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.requests import Request as FormRequest

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import ChannelRoute, CurrentUser, DatabaseSession
from app.features.channels.service import transaction
from app.features.messages import attachment_service as service
from app.features.messages.attachment_files import MAX_BYTES, validate_attachment
from app.features.messages.attachment_schemas import AttachmentResponse

slots = BoundedSemaphore(1)
BODY_TIMEOUT_SECONDS = 30
SEND_TIMEOUT_SECONDS = 60
router = APIRouter(
    prefix="/workspaces/{workspace_id}/channels/{channel_id}/messages/attachments",
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
    tags=["attachments"],
)


@router.post(
    "",
    response_model=AttachmentResponse,
    status_code=201,
    dependencies=[Depends(require_same_origin)],
)
async def upload(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
):
    def access():
        with transaction(session):
            service.authorize(session, workspace_id, channel_id, user.id, posting=True)

    await run_in_threadpool(access)
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "File service is busy. Please retry.")
    try:
        chunks, size = [], 0
        try:
            async with asyncio.timeout(BODY_TIMEOUT_SECONDS):
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > MAX_BYTES + 65536:
                        raise HTTPException(413, "Files must be at most 10 MB.")
                    chunks.append(chunk)
        except TimeoutError:
            raise HTTPException(408, "File upload timed out. Please retry.") from None
        payload = b"".join(chunks)
        chunks.clear()

        async def receive():
            return {"type": "http.request", "body": payload, "more_body": False}

        form_request = FormRequest(request.scope, receive)
        async with form_request.form(
            max_files=1, max_fields=1, max_part_size=2048
        ) as form:
            file = form.get("file")
            try:
                token = UUID(str(form.get("upload_request_id")))
            except ValueError:
                raise HTTPException(
                    422, "A valid upload request ID is required."
                ) from None
            if not isinstance(file, UploadFile) or len(form.multi_items()) != 2:
                raise HTTPException(422, "Choose one file per upload.")
            data = await file.read(MAX_BYTES + 1)
            validated = await run_in_threadpool(
                validate_attachment, file.filename or "", data
            )
        return await run_in_threadpool(
            service.upload_attachment,
            session,
            workspace_id,
            channel_id,
            user.id,
            token,
            validated,
        )
    finally:
        slots.release()


@router.delete(
    "/{attachment_id}", status_code=204, dependencies=[Depends(require_same_origin)]
)
def remove(
    workspace_id: UUID,
    channel_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
):
    service.remove_draft(session, workspace_id, channel_id, user.id, attachment_id)
    return Response(status_code=204)


class SlotResponse(Response):
    """Release the slot only after sending, so slow readers cannot stack buffers."""

    async def __call__(self, scope, receive, send):
        try:
            async with asyncio.timeout(SEND_TIMEOUT_SECONDS):
                await super().__call__(scope, receive, send)
        finally:
            slots.release()


def deliver(session, workspace_id, channel_id, user_id, attachment_id, preview):
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "File service is busy. Please retry.")
    try:
        data, name, content_type = service.download_attachment(
            session, workspace_id, channel_id, user_id, attachment_id, preview
        )
        return SlotResponse(
            data,
            media_type=content_type,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Content-Disposition": ("inline" if preview else "attachment")
                + "; filename=\"attachment\"; filename*=UTF-8''"
                + quote(name, safe=""),
                "Content-Security-Policy": "default-src 'none'; sandbox",
            },
        )
    except BaseException:
        slots.release()
        raise


@router.get("/{attachment_id}/download")
def download(
    workspace_id: UUID,
    channel_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
):
    return deliver(session, workspace_id, channel_id, user.id, attachment_id, False)


@router.get("/{attachment_id}/preview")
def preview(
    workspace_id: UUID,
    channel_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
):
    return deliver(session, workspace_id, channel_id, user.id, attachment_id, True)
