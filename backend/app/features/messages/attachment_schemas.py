from uuid import UUID

from pydantic import BaseModel


class AttachmentResponse(BaseModel):
    id: UUID
    filename: str
    content_type: str
    size: int
    has_preview: bool
