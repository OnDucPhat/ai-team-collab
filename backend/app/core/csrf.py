from fastapi import HTTPException, Request


def require_same_origin(request: Request) -> None:
    # Cookie authentication alone cannot stop a foreign page submitting a write.
    if request.headers.get("origin") != str(request.base_url).rstrip("/"):
        raise HTTPException(403, "This origin cannot submit changes.")
