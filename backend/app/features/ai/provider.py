"""Bounded, server-only text completion; feature routes supply authorized context."""

import asyncio
import json
import math
import os
from dataclasses import dataclass, field
from typing import Protocol

import httpx

MAX_INPUT_CHARS = 16000
MAX_RESPONSE_BYTES = 131072
SUPPORTED_MODELS = {"deepseek-flash", "deepseek-v4-pro"}


class AIProviderError(RuntimeError):
    def __init__(self, code: str, *, retryable: bool = False):
        self.code = code
        self.retryable = retryable
        super().__init__(f"AI request failed ({code}).")


@dataclass(frozen=True)
class AISettings:
    enabled: bool = False
    api_key: str = field(default="", repr=False)
    model: str = "deepseek-flash"
    max_output_tokens: int = 1024
    timeout_seconds: float = 30

    def __post_init__(self) -> None:
        if (
            self.model not in SUPPORTED_MODELS
            or type(self.max_output_tokens) is not int
            or not 1 <= self.max_output_tokens <= 4096
            or not math.isfinite(self.timeout_seconds)
            or not 1 <= self.timeout_seconds <= 60
            or (
                self.enabled
                and (
                    not self.api_key
                    or not self.api_key.isascii()
                    or len(self.api_key) > 512
                    or any(
                        not 33 <= ord(character) <= 126 for character in self.api_key
                    )
                )
            )
        ):
            raise AIProviderError("configuration")


@dataclass(frozen=True)
class TokenUsage:
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


@dataclass(frozen=True)
class TextCompletion:
    text: str
    model: str
    usage: TokenUsage | None


class TextProvider(Protocol):
    async def generate_text(
        self, prompt: str, *, system_prompt: str
    ) -> TextCompletion: ...


def load_ai_settings() -> AISettings:
    enabled = os.environ.get("AI_ENABLED", "false").strip().lower()
    if enabled == "false":
        return AISettings()
    if enabled != "true":
        raise AIProviderError("configuration")
    try:
        return AISettings(
            enabled=True,
            api_key=os.environ.get("DEEPSEEK_API_KEY", "").strip(),
            model=os.environ.get("DEEPSEEK_MODEL", "deepseek-flash").strip(),
            max_output_tokens=int(os.environ.get("AI_MAX_OUTPUT_TOKENS", "1024")),
            timeout_seconds=float(os.environ.get("AI_TIMEOUT_SECONDS", "30")),
        )
    except (TypeError, ValueError):
        raise AIProviderError("configuration") from None


def _http_error(status: int) -> AIProviderError:
    code = {
        400: "invalid_request",
        422: "invalid_request",
        401: "credentials",
        403: "credentials",
        402: "balance",
        429: "rate_limit",
    }.get(status, "unavailable")
    return AIProviderError(code, retryable=status >= 500)


def _completion(payload: object, max_output_tokens: int) -> TextCompletion:
    if not isinstance(payload, dict):
        raise AIProviderError("invalid_response")
    model = payload.get("model")
    choices = payload.get("choices")
    if (
        not isinstance(model, str)
        or not model.strip()
        or len(model) > 128
        or not isinstance(choices, list)
        or len(choices) != 1
        or not isinstance(choices[0], dict)
    ):
        raise AIProviderError("invalid_response")
    choice = choices[0]
    finish = choice.get("finish_reason")
    if finish != "stop":
        code = (
            {
                "length": "output_limit",
                "content_filter": "content_filter",
                "insufficient_system_resource": "unavailable",
                "aborted": "unavailable",
            }.get(finish, "invalid_response")
            if isinstance(finish, str)
            else "invalid_response"
        )
        raise AIProviderError(code)
    message = choice.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, str) or not content.strip():
        raise AIProviderError("invalid_response")
    usage = payload.get("usage")
    token_usage = None
    if usage is not None:
        if not isinstance(usage, dict):
            raise AIProviderError("invalid_response")
        counts = [
            usage.get(key)
            for key in ("prompt_tokens", "completion_tokens", "total_tokens")
        ]
        if (
            any(type(value) is not int or value < 0 for value in counts)
            or counts[1] > max_output_tokens
            or counts[2] != counts[0] + counts[1]
        ):
            raise AIProviderError("invalid_response")
        token_usage = TokenUsage(*counts)
    return TextCompletion(text=content, model=model, usage=token_usage)


class DeepSeekProvider:
    def __init__(
        self, settings: AISettings, *, transport: httpx.AsyncBaseTransport | None = None
    ):
        self.settings = settings
        self.transport = transport

    async def generate_text(self, prompt: str, *, system_prompt: str) -> TextCompletion:
        if not self.settings.enabled:
            raise AIProviderError("disabled")
        if (
            not isinstance(prompt, str)
            or not isinstance(system_prompt, str)
            or not prompt.strip()
            or not system_prompt.strip()
            or len(prompt) + len(system_prompt) > MAX_INPUT_CHARS
        ):
            raise AIProviderError("invalid_input")
        try:
            async with asyncio.timeout(self.settings.timeout_seconds):
                async with httpx.AsyncClient(
                    timeout=httpx.Timeout(self.settings.timeout_seconds, connect=5),
                    transport=self.transport,
                    trust_env=False,
                    follow_redirects=False,
                ) as client:
                    async with client.stream(
                        "POST",
                        "https://api.deepseek.com/chat/completions",
                        headers={"Authorization": f"Bearer {self.settings.api_key}"},
                        json={
                            "model": self.settings.model,
                            "messages": [
                                {"role": "system", "content": system_prompt},
                                {"role": "user", "content": prompt},
                            ],
                            "thinking": {"type": "disabled"},
                            "max_tokens": self.settings.max_output_tokens,
                            "stream": False,
                        },
                    ) as response:
                        if response.status_code != 200:
                            raise _http_error(response.status_code)
                        body = bytearray()
                        async for chunk in response.aiter_bytes():
                            if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                                raise AIProviderError("invalid_response")
                            body.extend(chunk)
                        payload = json.loads(body)
            return _completion(payload, self.settings.max_output_tokens)
        except (TimeoutError, httpx.TimeoutException):
            # A timeout can still be billed; callers decide whether to retry.
            raise AIProviderError("timeout") from None
        except httpx.HTTPError:
            raise AIProviderError("unavailable", retryable=True) from None
        except (ValueError, RecursionError):
            raise AIProviderError("invalid_response") from None
