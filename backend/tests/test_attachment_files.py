import io
import zipfile

import pytest
from fastapi import HTTPException
from PIL import Image


def validate(name, data):
    from app.features.messages.attachment_files import validate_attachment

    return validate_attachment(name, data)


def test_image_preview_is_normalized_and_filename_is_safe():
    data = io.BytesIO()
    Image.new("RGB", (40, 20), "red").save(data, "PNG")
    result = validate("../../ảnh.png", data.getvalue())
    assert result.filename == "ảnh.png"
    assert result.content_type == "image/png"
    assert result.preview.startswith(b"RIFF")


@pytest.mark.parametrize(
    "name,data",
    [
        ("a.png", b"%PDF-1.7\n%%EOF"),
        ("a.html", b"<html>"),
        ("a.pdf", b""),
        ("a.zip", b"not zip"),
        ("a.doc", b"not office"),
    ],
)
def test_invalid_file_is_rejected(name, data):
    with pytest.raises(HTTPException) as error:
        validate(name, data)
    assert error.value.status_code == 422


def test_decimal_ten_mb_limit():
    assert (
        validate("a.pdf", b"%PDF-1.7\n" + b" " * (10_000_000 - 14) + b"%%EOF").size
        == 10_000_000
    )
    with pytest.raises(HTTPException) as error:
        validate("a.pdf", b"%PDF-1.7\n" + b" " * 10_000_000 + b"%%EOF")
    assert error.value.status_code == 413


def test_office_zip_requires_real_container_and_no_macros():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "<document/>")
    assert validate("report.docx", data.getvalue()).content_type.endswith(
        "wordprocessingml.document"
    )
    with pytest.raises(HTTPException):
        validate("report.xlsx", data.getvalue())


def test_zip_traversal_is_rejected_without_extracting():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("../evil", "x")
    with pytest.raises(HTTPException):
        validate("a.zip", data.getvalue())
