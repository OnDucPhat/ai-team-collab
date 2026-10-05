import hashlib
import logging
import os
import re
import time
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)


class CloudinaryStore:
    def __init__(self) -> None:
        self.cloud = os.environ.get("CLOUDINARY_CLOUD_NAME", "").strip()
        self.key = os.environ.get("CLOUDINARY_API_KEY", "").strip()
        self.secret = os.environ.get("CLOUDINARY_API_SECRET", "").strip()
        if (
            not re.fullmatch(r"[a-zA-Z0-9_-]+", self.cloud)
            or not self.key
            or not self.secret
        ):
            raise HTTPException(503, "Profile photo storage is not configured.")

    def _request(
        self, action: str, params: dict[str, str], data: bytes | None = None
    ) -> dict:
        params = {**params, "timestamp": str(int(time.time()))}
        signed = (
            "&".join(f"{key}={params[key]}" for key in sorted(params)) + self.secret
        )
        fields = {
            **params,
            "api_key": self.key,
            "signature": hashlib.sha256(signed.encode()).hexdigest(),
        }
        try:
            with httpx.Client(timeout=httpx.Timeout(15, connect=5)) as client:
                response = client.post(
                    f"https://api.cloudinary.com/v1_1/{self.cloud}/image/{action}",
                    data=fields,
                    files={"file": ("avatar.webp", data, "image/webp")}
                    if data is not None
                    else None,
                )
                response.raise_for_status()
                payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("Invalid storage response.")
            return payload
        except (httpx.HTTPError, ValueError) as error:
            status = (
                error.response.status_code
                if isinstance(error, httpx.HTTPStatusError)
                else None
            )
            logger.warning(
                "Cloudinary %s failed: type=%s status=%s",
                action,
                type(error).__name__,
                status,
            )
            # Provider errors can contain request details; never relay them to users.
            raise HTTPException(
                502, "Photo storage is unavailable. Please try again."
            ) from None

    def upload(self, public_id: str, data: bytes) -> str:
        payload = self._request(
            "upload", {"public_id": public_id, "overwrite": "false"}, data
        )
        url = payload.get("secure_url")
        try:
            parsed = urlsplit(url) if isinstance(url, str) else None
            port = parsed.port if parsed else None
        except ValueError:
            parsed = None
        if (
            payload.get("public_id") != public_id
            or parsed is None
            or parsed.scheme != "https"
            or parsed.hostname != "res.cloudinary.com"
            or port not in {None, 443}
            or parsed.username is not None
        ):
            logger.warning("Cloudinary upload failed: type=InvalidDeliveryMetadata")
            raise HTTPException(502, "Photo storage returned an invalid image.")
        return url

    def destroy(self, public_id: str) -> None:
        payload = self._request(
            "destroy", {"public_id": public_id, "invalidate": "true"}
        )
        if payload.get("result") not in {"ok", "not found"}:
            raise HTTPException(502, "Photo cleanup is unavailable.")
