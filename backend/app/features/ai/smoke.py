"""Exercise the adapter with a fixed synthetic prompt, never application data."""

import argparse
import asyncio
import json
from pathlib import Path

import httpx
from dotenv import load_dotenv

from app.features.ai.provider import (
    AIProviderError,
    AISettings,
    DeepSeekProvider,
    load_ai_settings,
)


async def check(*, live: bool) -> int:
    settings = (
        load_ai_settings()
        if live
        else AISettings(
            enabled=True,
            api_key="mock-only",
            max_output_tokens=64,
        )
    )
    transport = (
        None
        if live
        else httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "model": "deepseek-flash",
                    "choices": [
                        {
                            "message": {"content": "AI integration ready"},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 12,
                        "completion_tokens": 4,
                        "total_tokens": 16,
                    },
                },
            )
        )
    )
    provider = DeepSeekProvider(settings, transport=transport)
    result = await provider.generate_text(
        "Reply with the text: AI integration ready",
        system_prompt=(
            "This is a synthetic connectivity test. Reply briefly in plain text."
        ),
    )
    print(
        json.dumps(
            {
                "status": "ok",
                "mode": "live" if live else "mock",
                "model": result.model,
                "prompt_tokens": result.usage.prompt_tokens if result.usage else None,
                "completion_tokens": result.usage.completion_tokens
                if result.usage
                else None,
            }
        )
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Call DeepSeek using server environment settings.",
    )
    args = parser.parse_args()
    if args.live:
        load_dotenv(Path(__file__).resolve().parents[3] / ".env", override=False)
    try:
        return asyncio.run(check(live=args.live))
    except AIProviderError as error:
        print(json.dumps({"status": "error", "code": error.code}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
