"""Bounded file identification; never trust the browser's MIME header."""

import io
import warnings
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 10_000_000
MAX_FILES = 5
TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".doc": "application/msword",
    ".xls": "application/vnd.ms-excel",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


@dataclass(frozen=True)
class ValidatedAttachment:
    filename: str
    content_type: str
    data: bytes
    preview: bytes | None = None

    @property
    def size(self) -> int:
        return len(self.data)


def validate_attachment(filename: str, data: bytes) -> ValidatedAttachment:
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Files must be at most 10 MB.")
    name = PurePosixPath(filename.replace("\\", "/")).name
    name = "".join(c for c in name if c.isprintable() and c not in '"<>')
    extension = PurePosixPath(name).suffix
    if len(name) > 180:
        name = name[: 180 - len(extension)] + name[len(name) - len(extension) :]
    suffix = extension.lower()
    if not data or suffix not in TYPES or not name:
        raise HTTPException(422, "Choose a supported nonempty file.")
    preview = None
    try:
        if suffix in {".jpg", ".jpeg", ".png", ".webp"}:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as image:
                    # Phones save multi-picture JPEGs, which Pillow reports as MPO.
                    expected = {
                        ".jpg": {"JPEG", "MPO"},
                        ".jpeg": {"JPEG", "MPO"},
                        ".png": {"PNG"},
                        ".webp": {"WEBP"},
                    }[suffix]
                    if (
                        image.format not in expected
                        or image.width * image.height > 16_000_000
                    ):
                        raise ValueError("Invalid image")
                    image.load()
                    image.thumbnail((960, 960))
                    normalized = ImageOps.exif_transpose(image).convert("RGB")
                    output = io.BytesIO()
                    normalized.save(output, "WEBP", quality=80)
                    preview = output.getvalue()
        elif suffix == ".pdf":
            if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-2048:]:
                raise ValueError("Invalid PDF")
        elif suffix in {".doc", ".xls"}:
            if not data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
                raise ValueError("Invalid Office file")
        else:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                infos = archive.infolist()
                if len(infos) > 1000 or sum(i.file_size for i in infos) > 100_000_000:
                    raise ValueError("Archive too large")
                names = [i.filename for i in infos]
                if any(
                    PurePosixPath(n).is_absolute()
                    or ".." in PurePosixPath(n.replace("\\", "/")).parts
                    for n in names
                ):
                    raise ValueError("Unsafe archive path")
                if suffix != ".zip":
                    required = (
                        "word/document.xml" if suffix == ".docx" else "xl/workbook.xml"
                    )
                    if (
                        "[Content_Types].xml" not in names
                        or required not in names
                        or any("vbaproject" in n.lower() for n in names)
                    ):
                        raise ValueError("Invalid Office container")
    except (
        ValueError,
        OSError,
        zipfile.BadZipFile,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise HTTPException(
            422, "File contents do not match a supported format."
        ) from None
    return ValidatedAttachment(name, TYPES[suffix], data, preview)
