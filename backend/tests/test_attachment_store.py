import hashlib

import httpx
import pytest
from fastapi import HTTPException


@pytest.fixture
def credentials(monkeypatch):
    monkeypatch.setenv("CLOUDINARY_CLOUD_NAME", "test-cloud")
    monkeypatch.setenv("CLOUDINARY_API_KEY", "test-key")
    monkeypatch.setenv("CLOUDINARY_API_SECRET", "test-secret")


def store(handler):
    from app.features.messages.attachment_store import AttachmentStore

    return AttachmentStore(transport=httpx.MockTransport(handler))


def test_upload_uses_authenticated_raw_and_checks_metadata(credentials):
    def provider(request):
        body = request.read().decode()
        assert request.url.path.endswith("/raw/upload")
        assert "authenticated" in body and "false" in body
        assert "test-secret" not in body
        return httpx.Response(
            200,
            json={
                "public_id": "ai-team-collab/attachments/id.pdf",
                "resource_type": "raw",
                "type": "authenticated",
                "bytes": 3,
            },
        )

    store(provider).upload(
        "ai-team-collab/attachments/id.pdf", b"pdf", "raw", "application/pdf"
    )


def test_upload_rejects_public_delivery(credentials):
    with pytest.raises(HTTPException) as error:
        store(
            lambda r: httpx.Response(
                200,
                json={
                    "public_id": "id",
                    "resource_type": "raw",
                    "type": "upload",
                    "bytes": 3,
                },
            )
        ).upload("id", b"pdf", "raw", "application/pdf")
    assert error.value.status_code == 502


def test_download_signed_and_bounded(credentials):
    def provider(request):
        fields = dict(request.url.params)
        signature = fields.pop("signature")
        fields.pop("api_key")
        text = "&".join(f"{k}={fields[k]}" for k in sorted(fields)) + "test-secret"
        assert signature == hashlib.sha256(text.encode()).hexdigest()
        assert fields["type"] == "authenticated"
        assert "expires_at" in fields
        return httpx.Response(200, content=b"abc")

    assert store(provider).download("id", "raw", "", 3) == b"abc"
    with pytest.raises(HTTPException):
        store(lambda r: httpx.Response(200, content=b"abcd")).download(
            "id", "raw", "", 3
        )


def test_provider_error_does_not_expose_url_or_secret(credentials):
    with pytest.raises(HTTPException) as error:
        store(lambda r: httpx.Response(401, text="test-secret")).download(
            "id", "raw", "", 3
        )
    assert "test-secret" not in error.value.detail


@pytest.mark.parametrize("action", ["upload", "download", "destroy"])
def test_provider_failure_is_logged_without_secrets(credentials, caplog, action):
    failing = store(lambda r: httpx.Response(500, text="test-secret"))
    call = {
        "upload": lambda: failing.upload("id", b"pdf", "raw", "application/pdf"),
        "download": lambda: failing.download("id", "raw", "", 3),
        "destroy": lambda: failing.destroy("id", "raw"),
    }[action]
    with caplog.at_level("WARNING"), pytest.raises(HTTPException):
        call()
    assert f"Attachment storage {action} failed" in caplog.text
    assert "status=500" in caplog.text
    assert "test-secret" not in caplog.text
