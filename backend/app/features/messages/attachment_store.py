"""Server-only authenticated Cloudinary assets. Never return provider URLs."""

import hashlib
import logging
import os
import re
import time

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)


def failed(action, error):
    status = (
        error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
    )
    logger.warning(
        "Attachment storage %s failed: type=%s status=%s",
        action,
        type(error).__name__,
        status,
    )


class AttachmentStore:
    def __init__(self, *, transport=None):
        self.cloud = os.environ.get("CLOUDINARY_CLOUD_NAME", "").strip()
        self.key = os.environ.get("CLOUDINARY_API_KEY", "").strip()
        self.secret = os.environ.get("CLOUDINARY_API_SECRET", "").strip()
        self.transport = transport
        if (
            not re.fullmatch(r"[a-zA-Z0-9_-]+", self.cloud)
            or not self.key
            or not self.secret
        ):
            raise HTTPException(503, "File storage is not configured.")

    def signed(self, params):
        params = {**params, "timestamp": str(int(time.time()))}
        plain = "&".join(f"{k}={params[k]}" for k in sorted(params)) + self.secret
        return {
            **params,
            "api_key": self.key,
            "signature": hashlib.sha256(plain.encode()).hexdigest(),
        }

    def client(self):
        return httpx.Client(
            timeout=httpx.Timeout(30, connect=5),
            transport=self.transport,
            follow_redirects=False,
        )

    def upload(self, public_id, data, resource_type, content_type):
        params = self.signed(
            {"public_id": public_id, "type": "authenticated", "overwrite": "false"}
        )
        try:
            with self.client() as client:
                result = client.post(
                    f"https://api.cloudinary.com/v1_1/{self.cloud}/{resource_type}/upload",
                    data=params,
                    files={"file": ("file", data, content_type)},
                )
                result.raise_for_status()
                value = result.json()
            if not isinstance(value, dict) or any(
                value.get(k) != v
                for k, v in {
                    "public_id": public_id,
                    "type": "authenticated",
                    "resource_type": resource_type,
                    "bytes": len(data),
                }.items()
            ):
                raise ValueError("Unexpected asset")
            return value.get("format", "")
        except (httpx.HTTPError, ValueError) as error:
            failed("upload", error)
            raise HTTPException(
                502, "File storage is unavailable. Please retry."
            ) from None

    def download(self, public_id, resource_type, file_format, max_bytes):
        params = {
            "public_id": public_id,
            "type": "authenticated",
            "expires_at": str(int(time.time()) + 60),
        }
        if file_format:
            params["format"] = file_format
        try:
            chunks = []
            size = 0
            with (
                self.client() as client,
                client.stream(
                    "GET",
                    f"https://api.cloudinary.com/v1_1/{self.cloud}/{resource_type}/download",
                    params=self.signed(params),
                ) as response,
            ):
                response.raise_for_status()
                for chunk in response.iter_bytes(64 * 1024):
                    size += len(chunk)
                    if size > max_bytes:
                        raise ValueError("Oversized asset")
                    chunks.append(chunk)
            return b"".join(chunks)
        except (httpx.HTTPError, ValueError) as error:
            failed("download", error)
            raise HTTPException(
                502, "File download is unavailable. Please retry."
            ) from None

    def destroy(self, public_id, resource_type):
        try:
            with self.client() as client:
                result = client.post(
                    f"https://api.cloudinary.com/v1_1/{self.cloud}/{resource_type}/destroy",
                    data=self.signed(
                        {
                            "public_id": public_id,
                            "type": "authenticated",
                            "invalidate": "true",
                        }
                    ),
                )
                result.raise_for_status()
                value = result.json()
            if not isinstance(value, dict) or value.get("result") not in {
                "ok",
                "not found",
            }:
                raise ValueError("Cleanup not confirmed")
        except (httpx.HTTPError, ValueError) as error:
            failed("destroy", error)
            raise HTTPException(502, "File cleanup is unavailable.") from None
