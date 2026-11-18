import pytest

from app.features.ai.provider import AIProviderError
from app.features.ai.suggestions import parse_suggestion


@pytest.mark.parametrize(
    "output",
    [
        "not json",
        '{"suggestion":{"title":" ","description":"x"}}',
        '{"suggestion":{"title":"x","description":"x","assignee":"Admin"}}',
        '{"suggestion":null}',
        '{"suggestion":{"title":123,"description":null}}',
    ],
)
def test_malformed_drafts_are_rejected(output):
    with pytest.raises(AIProviderError, match="invalid_response"):
        parse_suggestion(output)


def test_structured_draft_and_no_actionable():
    result = parse_suggestion(
        '{"suggestion":{"title":" Viết báo cáo ","description":"Bản nháp"}}'
    )
    assert result.suggestion.title == "Viết báo cáo"
    assert (
        parse_suggestion('{"suggestion":null,"reason":"no_actionable"}').suggestion
        is None
    )


@pytest.mark.parametrize(
    "draft",
    [
        {"title": "x" * 201, "description": "x"},
        {"title": "x", "description": "x" * 5001},
    ],
)
def test_output_lengths_are_enforced(draft):
    import json

    with pytest.raises(AIProviderError, match="invalid_response"):
        parse_suggestion(json.dumps({"suggestion": draft}))
