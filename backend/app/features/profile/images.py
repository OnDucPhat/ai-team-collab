"""Bounded decoding and metadata-free avatar normalization."""

import io
import warnings

from fastapi import HTTPException, Request
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException

MAX_AVATAR_BYTES = 2 * 1024 * 1024
MAX_MULTIPART_BYTES = MAX_AVATAR_BYTES + 64 * 1024


async def read_avatar(request: Request) -> bytes:
    # Bound the entire stream before multipart parsing can spool unlimited input.
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_MULTIPART_BYTES:
            raise HTTPException(413, "Choose an image up to 2 MB.")
        body.extend(chunk)

    async def receive():
        return {"type": "http.request", "body": bytes(body), "more_body": False}

    bounded_request = Request(request.scope, receive)
    try:
        async with bounded_request.form(max_files=1, max_fields=0) as form:
            file = form.get("file")
            if len(form) != 1 or not isinstance(file, UploadFile):
                raise HTTPException(422, "Send one image in the file field.")
            data = await file.read(MAX_AVATAR_BYTES + 1)
    except StarletteHTTPException as error:
        if error.status_code == 400:
            raise HTTPException(422, "Send one image in the file field.") from None
        raise
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(413, "Choose an image up to 2 MB.")
    return data


def normalize_avatar(data: bytes) -> bytes:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if (
                    image.format not in {"JPEG", "PNG", "WEBP"}
                    or getattr(image, "n_frames", 1) != 1
                    or max(image.size) > 4096
                    or image.width * image.height > 16_777_216
                ):
                    raise ValueError("Unsupported image.")
                image.load()
                oriented = ImageOps.exif_transpose(image)
                cropped = ImageOps.fit(
                    oriented.convert("RGBA"),
                    (512, 512),
                    method=Image.Resampling.LANCZOS,
                )
                # A new image has no EXIF, ICC profile or other source metadata.
                clean = Image.new("RGBA", (512, 512))
                clean.paste(cropped)
                output = io.BytesIO()
                clean.save(output, "WEBP", quality=85)
                return output.getvalue()
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise HTTPException(
            422,
            "Choose a valid, static JPG, PNG or WebP image up to 4096 pixels per side.",
        ) from None
