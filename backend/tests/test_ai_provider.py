import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.features.ai.provider import (
    AIProviderError,
    AISettings,
    DeepSeekProvider,
    load_ai_settings,
)
from app.main import create_app


def completion(**extra):
    return {
        "model": "deepseek-flash",
        "choices": [
            {
                "message": {"role": "assistant", "content": "Xin chào"},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 10, "completion_tokens": 3, "total_tokens": 13},
        **extra,
    }


def generate(handler, *, settings=None, prompt="Synthetic test", system_prompt="Help"):
    provider = DeepSeekProvider(
        settings or AISettings(enabled=True, api_key="test-secret"),
        transport=httpx.MockTransport(handler),
    )
    return asyncio.run(provider.generate_text(prompt, system_prompt=system_prompt))


def test_sends_bounded_request_and_returns_text_and_usage():
    requests = []

    def handle(request):
        requests.append(request)
        return httpx.Response(200, json=completion())

    result = generate(handle)
    assert result.text == "Xin chào"
    assert result.model == "deepseek-flash"
    assert result.usage.prompt_tokens == 10
    assert result.usage.completion_tokens == 3
    request = requests[0]
    assert request.url == "https://api.deepseek.com/chat/completions"
    assert request.headers["authorization"] == "Bearer test-secret"
    payload = json.loads(request.content)
    assert payload["messages"] == [
        {"role": "system", "content": "Help"},
        {"role": "user", "content": "Synthetic test"},
    ]
    assert payload["thinking"] == {"type": "disabled"}
    assert payload["max_tokens"] == 1024
    assert payload["stream"] is False
    assert "tools" not in payload
    assert len(requests) == 1


def test_selected_model_and_output_budget_are_used():
    def handle(request):
        body = json.loads(request.content)
        assert body["model"] == "deepseek-v4-pro"
        assert body["max_tokens"] == 256
        return httpx.Response(200, json=completion(model="deepseek-v4-pro"))

    assert (
        generate(
            handle,
            settings=AISettings(
                enabled=True,
                api_key="test-secret",
                model="deepseek-v4-pro",
                max_output_tokens=256,
            ),
        ).model
        == "deepseek-v4-pro"
    )


def test_disabled_provider_never_calls_network():
    calls = []
    with pytest.raises(AIProviderError) as error:
        generate(lambda request: calls.append(request), settings=AISettings())
    assert error.value.code == "disabled"
    assert not calls


@pytest.mark.parametrize(
    "prompt,system",
    [
        ("", "Help"),
        ("  ", "Help"),
        ("a" * 16001, "Help"),
        ("ok", ""),
        ("a" * 15000, "b" * 1001),
    ],
)
def test_invalid_input_never_calls_network(prompt, system):
    calls = []
    with pytest.raises(AIProviderError) as error:
        generate(
            lambda request: calls.append(request), prompt=prompt, system_prompt=system
        )
    assert error.value.code == "invalid_input"
    assert not calls


@pytest.mark.parametrize(
    "status,code",
    [
        (400, "invalid_request"),
        (401, "credentials"),
        (403, "credentials"),
        (402, "balance"),
        (422, "invalid_request"),
        (429, "rate_limit"),
        (500, "unavailable"),
        (503, "unavailable"),
        (302, "unavailable"),
    ],
)
def test_provider_errors_are_private_and_never_retried(status, code, caplog):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(
            status,
            text="private response and test-secret",
            headers={"Location": "https://other.example"},
        )

    with pytest.raises(AIProviderError) as error:
        generate(handle)
    assert error.value.code == code
    assert "private response" not in str(error.value)
    assert "test-secret" not in str(error.value)
    assert "test-secret" not in caplog.text
    assert len(calls) == 1


@pytest.mark.parametrize(
    "exception,code",
    [
        (httpx.ReadTimeout, "timeout"),
        (httpx.ConnectError, "unavailable"),
    ],
)
def test_transport_errors_do_not_expose_request_details(exception, code):
    def handle(request):
        raise exception("test-secret private request", request=request)

    with pytest.raises(AIProviderError) as error:
        generate(handle)
    assert error.value.code == code
    assert "test-secret" not in str(error.value)
    assert error.value.__suppress_context__


def test_total_deadline_includes_wait_for_response():
    async def handle(request):
        await asyncio.sleep(2)
        return httpx.Response(200, json=completion())

    with pytest.raises(AIProviderError) as error:
        generate(
            handle,
            settings=AISettings(
                enabled=True,
                api_key="test-secret",
                timeout_seconds=1,
            ),
        )
    assert error.value.code == "timeout"


@pytest.mark.parametrize(
    "payload",
    [
        [],
        {},
        completion(choices=[]),
        completion(model=""),
        completion(choices=[{"message": {"content": None}, "finish_reason": "stop"}]),
        completion(choices=[{"message": {"content": " "}, "finish_reason": "stop"}]),
        completion(
            usage={"prompt_tokens": True, "completion_tokens": 3, "total_tokens": 4}
        ),
        completion(
            usage={"prompt_tokens": 10, "completion_tokens": -1, "total_tokens": 9}
        ),
        completion(
            usage={"prompt_tokens": 10, "completion_tokens": 1025, "total_tokens": 1035}
        ),
    ],
)
def test_malformed_results_are_rejected(payload):
    with pytest.raises(AIProviderError) as error:
        generate(lambda request: httpx.Response(200, json=payload))
    assert error.value.code == "invalid_response"


def test_invalid_json_is_private():
    with pytest.raises(AIProviderError) as error:
        generate(lambda request: httpx.Response(200, text="private response"))
    assert error.value.code == "invalid_response"
    assert "private response" not in str(error.value)


@pytest.mark.parametrize(
    "finish,code",
    [
        ("length", "output_limit"),
        ("content_filter", "content_filter"),
        ("insufficient_system_resource", "unavailable"),
        ("aborted", "unavailable"),
        ("tool_calls", "invalid_response"),
    ],
)
def test_incomplete_results_are_not_reported_as_success(finish, code):
    payload = completion(
        choices=[{"message": {"content": "Partial output"}, "finish_reason": finish}]
    )
    with pytest.raises(AIProviderError) as error:
        generate(lambda request: httpx.Response(200, json=payload))
    assert error.value.code == code


def test_response_body_is_bounded():
    with pytest.raises(AIProviderError) as error:
        generate(lambda request: httpx.Response(200, content=b" " * 131073))
    assert error.value.code == "invalid_response"


def test_disabled_settings_ignore_unused_invalid_config(monkeypatch):
    monkeypatch.delenv("AI_ENABLED", raising=False)
    monkeypatch.setenv("AI_TIMEOUT_SECONDS", "broken")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "private-key")
    settings = load_ai_settings()
    assert not settings.enabled
    assert "private-key" not in repr(settings)


def test_enabled_settings_load_only_server_environment(monkeypatch):
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "private-key")
    monkeypatch.setenv("DEEPSEEK_MODEL", "deepseek-v4-pro")
    monkeypatch.setenv("AI_MAX_OUTPUT_TOKENS", "512")
    monkeypatch.setenv("AI_TIMEOUT_SECONDS", "15")
    settings = load_ai_settings()
    assert settings.enabled
    assert settings.model == "deepseek-v4-pro"
    assert settings.max_output_tokens == 512
    assert settings.timeout_seconds == 15
    assert "private-key" not in repr(settings)


@pytest.mark.parametrize(
    "name,value",
    [
        ("AI_ENABLED", "maybe"),
        ("DEEPSEEK_API_KEY", ""),
        ("DEEPSEEK_API_KEY", "private\nkey"),
        ("DEEPSEEK_MODEL", "retired-model"),
        ("AI_MAX_OUTPUT_TOKENS", "0"),
        ("AI_MAX_OUTPUT_TOKENS", "4097"),
        ("AI_TIMEOUT_SECONDS", "nan"),
        ("AI_TIMEOUT_SECONDS", "0"),
        ("AI_TIMEOUT_SECONDS", "61"),
    ],
)
def test_invalid_enabled_settings_fail_without_echoing_values(monkeypatch, name, value):
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "private-key")
    monkeypatch.setenv(name, value)
    with pytest.raises(AIProviderError) as error:
        load_ai_settings()
    assert error.value.code == "configuration"
    assert "private" not in str(error.value)


def test_ai_config_does_not_change_existing_health_or_expose_a_public_ai_endpoint(
    monkeypatch,
):
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    with TestClient(create_app()) as client:
        assert client.get("/health").status_code == 200
        assert not any(
            path.startswith("/ai")
            for path in client.get("/openapi.json").json()["paths"]
        )
