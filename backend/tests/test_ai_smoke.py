import asyncio
import json

from app.features.ai.smoke import check


def test_default_smoke_uses_mock_and_reports_no_secrets(capsys, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "private-key")
    assert asyncio.run(check(live=False)) == 0
    output = capsys.readouterr().out
    assert json.loads(output)["mode"] == "mock"
    assert "private-key" not in output
    assert "AI integration ready" not in output
