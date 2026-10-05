import hashlib
import io
import re
import threading
from urllib.parse import parse_qs

import httpx
import pytest
from PIL import Image
from sqlalchemy import event, text

from app.core.database import get_engine
from app.features.auth.models import User

ORIGIN = {"Origin": "http://testserver"}


def image_bytes(fmt="PNG", size=(40, 30), animated=False):
    out = io.BytesIO()
    image = Image.new("RGB", size, "red")
    if animated:
        image.save(
            out,
            fmt,
            save_all=True,
            append_images=[Image.new("RGB", size, "blue")],
            duration=100,
            loop=0,
        )
    else:
        image.save(out, fmt)
    return out.getvalue()


@pytest.fixture
def provider(monkeypatch):
    for key, value in [
        ("CLOUDINARY_CLOUD_NAME", "test-cloud"),
        ("CLOUDINARY_API_KEY", "test-key"),
        ("CLOUDINARY_API_SECRET", "test-secret"),
    ]:
        monkeypatch.setenv(key, value)
    state = {
        "assets": {},
        "deleted": [],
        "uploads": [],
        "fail_upload": False,
        "fail_delete": False,
    }

    def handle(request):
        assert request.url.host == "api.cloudinary.com"
        if request.url.path.endswith("/upload"):
            fields = dict(re.findall(rb'name="(\w+)"\r\n\r\n([^\r]+)', request.content))
            fields = {key.decode(): value.decode() for key, value in fields.items()}
            signed = (
                "&".join(
                    f"{key}={fields[key]}"
                    for key in sorted(fields)
                    if key not in ["api_key", "signature"]
                )
                + "test-secret"
            )
            assert fields["signature"] == hashlib.sha256(signed.encode()).hexdigest()
            assert fields["overwrite"] == "false"
            public_id = fields["public_id"]
            assert re.fullmatch(
                r"ai-team-collab/avatars/(?:[a-f0-9-]+/)?[a-f0-9]{32}", public_id
            )
            data = request.content.split(b"Content-Type: image/webp\r\n\r\n", 1)[
                1
            ].rsplit(b"\r\n--", 1)[0]
            with Image.open(io.BytesIO(data)) as img:
                assert img.format == "WEBP" and img.size == (512, 512)
                assert not img.getexif()
            state["uploads"].append(public_id)
            if state.get("block"):
                state["entered"].set()
                assert state["release"].wait(5)
            if state["fail_upload"]:
                return httpx.Response(
                    500, json={"error": {"message": "provider secret details"}}
                )
            state["assets"][public_id] = data
            return httpx.Response(
                200,
                json={
                    "public_id": public_id,
                    "secure_url": state.get(
                        "url",
                        f"https://res.cloudinary.com/test-cloud/image/upload/{public_id}.webp",
                    ),
                },
            )
        fields = {
            key: value[0] for key, value in parse_qs(request.content.decode()).items()
        }
        signed = (
            "&".join(
                f"{key}={fields[key]}"
                for key in sorted(fields)
                if key not in ["api_key", "signature"]
            )
            + "test-secret"
        )
        assert fields["signature"] == hashlib.sha256(signed.encode()).hexdigest()
        assert fields["invalidate"] == "true"
        if state["fail_delete"]:
            return httpx.Response(500, json={"error": {}})
        state["deleted"].append(fields["public_id"])
        state["assets"].pop(fields["public_id"], None)
        return httpx.Response(200, json={"result": "ok"})

    real_init = httpx.Client.__init__

    def init(instance, *args, **kwargs):
        if not kwargs.get("transport"):
            kwargs["transport"] = httpx.MockTransport(handle)
        real_init(instance, *args, **kwargs)

    monkeypatch.setattr(httpx.Client, "__init__", init)
    return state


def upload(profile_client, data=None, **kwargs):
    return profile_client.post(
        "/users/me/avatar",
        files={
            "file": ("photo.png", image_bytes() if data is None else data, "image/png")
        },
        headers=ORIGIN,
        **kwargs,
    )


# Missing route, normalization or ownership persistence fails this test.
def test_upload_replaces_and_delete_is_idempotent(profile_client, provider):
    response = upload(profile_client)
    assert response.status_code == 200
    first = response.json()["avatar_url"]
    assert profile_client.get("/users/me").json()["avatar_url"] == first
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM user_avatars")) == 1
        assert (
            connection.scalar(
                text("SELECT relrowsecurity FROM pg_class WHERE relname='user_avatars'")
            )
            is True
        )
    response = upload(profile_client, image_bytes("JPEG"))
    assert response.status_code == 200 and response.json()["avatar_url"] != first
    assert len(provider["assets"]) == 1 and len(provider["deleted"]) == 1
    response = profile_client.delete("/users/me/avatar", headers=ORIGIN)
    assert response.status_code == 200 and response.json()["avatar_url"] is None
    assert profile_client.delete("/users/me/avatar", headers=ORIGIN).status_code == 200
    assert provider["assets"] == {}


@pytest.mark.parametrize(
    "data,status",
    [
        (b"not a photo", 422),
        (image_bytes("GIF"), 422),
        (image_bytes("WEBP", animated=True), 422),
        (image_bytes(size=(4097, 1)), 422),
        (b"x" * 2097153, 413),
        (image_bytes()[:40], 422),
    ],
    ids=["corrupt", "gif", "animated", "dimensions", "bytes", "truncated"],
)
def test_invalid_images_do_not_reach_storage(profile_client, provider, data, status):
    response = upload(profile_client, data)
    assert response.status_code == status
    assert provider["uploads"] == []
    assert profile_client.get("/users/me").json()["avatar_url"] is None


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_actual_image_content_accepted_with_misleading_filename(
    profile_client, provider, fmt
):
    response = profile_client.post(
        "/users/me/avatar",
        files={"file": ("photo.txt", image_bytes(fmt), "text/plain")},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    assert response.json()["avatar_url"].startswith("https://res.cloudinary.com/")


def test_missing_provider_configuration_does_not_block_name_api(
    profile_client, monkeypatch
):
    for key in ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]:
        monkeypatch.delenv(key, raising=False)
    assert upload(profile_client).status_code == 503
    assert profile_client.get("/users/me").status_code == 200
    assert profile_client.delete("/users/me/avatar", headers=ORIGIN).status_code == 200


def test_provider_failure_preserves_saved_avatar(profile_client, provider):
    old = upload(profile_client).json()["avatar_url"]
    provider["fail_upload"] = True
    response = upload(profile_client)
    assert response.status_code == 502
    assert "secret details" not in response.text
    assert profile_client.get("/users/me").json()["avatar_url"] == old
    assert len(provider["assets"]) == 1


def test_database_failure_compensates_new_upload(profile_client, provider):
    old = upload(profile_client).json()["avatar_url"]

    def fail(mapper, connection, target):
        raise RuntimeError("DB failure")

    event.listen(User, "before_update", fail)
    try:
        with pytest.raises(RuntimeError, match="DB failure"):
            upload(profile_client)
    finally:
        event.remove(User, "before_update", fail)
    assert profile_client.get("/users/me").json()["avatar_url"] == old
    assert len(provider["assets"]) == 1
    assert len(provider["deleted"]) == 1


def test_old_asset_cleanup_failure_does_not_report_committed_change_as_failed(
    profile_client, provider, caplog
):
    old = upload(profile_client).json()["avatar_url"]
    provider["fail_delete"] = True
    response = upload(profile_client)
    assert response.status_code == 200
    assert profile_client.get("/users/me").json()["avatar_url"] != old
    assert "cleanup" in caplog.text.lower()
    assert profile_client.delete("/users/me/avatar", headers=ORIGIN).status_code == 200
    assert profile_client.get("/users/me").json()["avatar_url"] is None


@pytest.mark.parametrize("method", ["post", "delete"])
def test_avatar_writes_reject_cross_origin_before_storage(
    profile_client, provider, method
):
    response = profile_client.request(
        method, "/users/me/avatar", headers={"Origin": "https://attacker.invalid"}
    )
    assert response.status_code == 403
    assert provider["uploads"] == []


@pytest.mark.parametrize("method", ["post", "delete"])
def test_avatar_requires_login_before_storage(provider, method):
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app()) as other:
        response = other.request(method, "/users/me/avatar", headers=ORIGIN)
    assert response.status_code == 401
    assert provider["uploads"] == []


def test_upload_does_not_lock_user_during_provider_request(profile_client, provider):
    provider.update(block=True, entered=threading.Event(), release=threading.Event())
    result = {}

    def first():
        result["upload"] = upload(profile_client)

    def second():
        result["patch"] = profile_client.patch(
            "/users/me", json={"display_name": "Grace"}, headers=ORIGIN
        )

    def third():
        result["delete"] = profile_client.delete("/users/me/avatar", headers=ORIGIN)

    thread1 = threading.Thread(target=first)
    thread1.start()
    assert provider["entered"].wait(5)
    thread2 = threading.Thread(target=second)
    thread3 = threading.Thread(target=third)
    thread2.start()
    thread3.start()
    try:
        thread2.join(1)
        thread3.join(1)
        assert not thread2.is_alive() and not thread3.is_alive()
    finally:
        provider["release"].set()
        thread1.join(5)
        thread2.join(5)
        thread3.join(5)
    assert (
        result["upload"].status_code
        == result["patch"].status_code
        == result["delete"].status_code
        == 200
    )
    saved = profile_client.get("/users/me").json()
    assert saved["display_name"] == "Grace" and saved["avatar_url"]
    assert len(provider["assets"]) == 1


@pytest.mark.parametrize(
    "url",
    ["http://insecure.invalid/photo", "https://[broken", "not-a-url"],
    ids=["insecure", "malformed", "relative"],
)
def test_invalid_provider_url_is_rejected_and_compensated(
    profile_client, provider, url
):
    provider["url"] = url
    response = upload(profile_client)
    assert response.status_code == 502
    assert profile_client.get("/users/me").json()["avatar_url"] is None
    assert provider["assets"] == {}


# A real committed row must not lose its asset when the commit acknowledgement is lost.
def test_commit_acknowledgement_loss_preserves_referenced_asset(
    profile_client, provider, monkeypatch
):
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import Session

    real_commit = Session.commit

    def lost_ack(session):
        real_commit(session)
        raise OperationalError("COMMIT", {}, OSError("connection lost after commit"))

    monkeypatch.setattr(Session, "commit", lost_ack)
    with pytest.raises(OperationalError):
        upload(profile_client)
    with get_engine().connect() as connection:
        public_id = connection.scalar(text("SELECT public_id FROM user_avatars"))
        url = connection.scalar(
            text("SELECT avatar_url FROM users WHERE email = :email"),
            {"email": "ada@example.com"},
        )
    assert public_id and public_id in provider["assets"]
    assert public_id not in provider["deleted"]
    assert public_id in url


# Preserve the asset if reconciliation cannot verify database ownership.
def test_commit_ack_loss_and_unavailable_verification_retains_asset(
    profile_client, provider, monkeypatch
):
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import Session

    real_commit = Session.commit

    def unavailable_bind(*args, **kwargs):
        raise OperationalError("CONNECT", {}, OSError("database unavailable"))

    def lost_ack(session):
        real_commit(session)
        monkeypatch.setattr(Session, "get_bind", unavailable_bind)
        raise OperationalError("COMMIT", {}, OSError("connection lost after commit"))

    monkeypatch.setattr(Session, "commit", lost_ack)
    with pytest.raises(OperationalError):
        upload(profile_client)
    assert len(provider["uploads"]) == 1
    assert provider["uploads"][0] in provider["assets"]
    assert not provider["deleted"]


def test_delete_saved_avatar_without_config_clears_reference(
    profile_client, provider, monkeypatch, caplog
):
    assert upload(profile_client).status_code == 200
    for key in ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]:
        monkeypatch.delenv(key)
    response = profile_client.delete("/users/me/avatar", headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["avatar_url"] is None
    assert "cleanup deferred" in caplog.text.lower()
    assert profile_client.get("/users/me").json()["avatar_url"] is None


def test_uploads_are_throttled_per_user_before_reading_body(profile_client, provider):
    for _ in range(10):
        assert (
            profile_client.post(
                "/users/me/avatar", content=b"not-multipart", headers=ORIGIN
            ).status_code
            == 422
        )

    def forbidden_body():
        raise AssertionError("Throttled upload body must not be read")
        yield b"unreachable"

    response = profile_client.post(
        "/users/me/avatar", content=forbidden_body(), headers=ORIGIN
    )
    assert response.status_code == 429
    assert 1 <= int(response.headers["retry-after"]) <= 900
    assert provider["uploads"] == []
    profile_client.post(
        "/auth/register",
        json={
            "email": "bob@example.com",
            "password": "correct horse 1",
            "display_name": "Bob",
        },
    )
    profile_client.post(
        "/auth/login", json={"email": "bob@example.com", "password": "correct horse 1"}
    )
    assert upload(profile_client).status_code == 200


def test_provider_failure_logs_only_status_and_type(profile_client, provider, caplog):
    provider["fail_upload"] = True
    assert upload(profile_client).status_code == 502
    assert "HTTPStatusError" in caplog.text and "500" in caplog.text
    for secret in ["test-key", "test-secret", "provider secret details", "signature="]:
        assert secret not in caplog.text


@pytest.mark.parametrize(
    "url",
    [
        "https://attacker.invalid/photo.webp",
        "https://res.cloudinary.com.attacker.invalid/photo.webp",
    ],
)
def test_unexpected_provider_delivery_host_rejected(profile_client, provider, url):
    provider["url"] = url
    assert upload(profile_client).status_code == 502
    assert provider["assets"] == {}


def test_public_avatar_url_does_not_expose_user_id(profile_client, provider):
    response = upload(profile_client)
    assert response.status_code == 200
    assert response.json()["id"] not in response.json()["avatar_url"]
