import asyncio
import json

from app.features.ai.evaluation import (
    SUGGESTION_SAMPLES,
    SUMMARY_SAMPLES,
    markdown_table,
    run_samples,
)
from app.features.ai.provider import AIProviderError, TextCompletion
from app.features.ai.suggestions import SYSTEM_PROMPT
from app.features.ai.summaries import SUMMARY_PROMPT, summary_prompt


class RecordingProvider:
    def __init__(self, outputs=None):
        self.calls = []
        self.outputs = outputs or {}

    async def generate_text(self, prompt, *, system_prompt):
        self.calls.append((prompt, system_prompt))
        output = self.outputs.get(len(self.calls))
        if isinstance(output, Exception):
            raise output
        if output is None:
            output = (
                '{"suggestion":null,"reason":"no_actionable"}'
                if system_prompt == SYSTEM_PROMPT
                else '{"decisions":[],"open_tasks":[],"unanswered_questions":[]}'
            )
        return TextCompletion(output, "mock", None)


def test_samples_match_the_scrum_136_dataset():
    assert [sample.id for sample in SUGGESTION_SAMPLES] == [
        f"T{number:02}" for number in range(1, 13)
    ]
    assert [sample.id for sample in SUMMARY_SAMPLES] == [
        f"S{number:02}" for number in range(1, 9)
    ]
    assert all(sample.message.strip() for sample in SUGGESTION_SAMPLES)
    assert all(
        sample.messages and all(text.strip() for text in sample.messages)
        for sample in SUMMARY_SAMPLES
    )


def test_samples_use_the_same_prompts_and_payloads_as_the_api():
    provider = RecordingProvider()
    results = asyncio.run(run_samples(provider))

    assert len(results) == 20
    first_message = SUGGESTION_SAMPLES[0].message
    assert provider.calls[0] == (
        json.dumps({"message": first_message}, ensure_ascii=False),
        SYSTEM_PROMPT,
    )
    first_chat = SUMMARY_SAMPLES[0].messages
    assert provider.calls[12] == (summary_prompt(first_chat), SUMMARY_PROMPT)


def test_summary_prompt_keeps_messages_in_chronological_order():
    prompt = summary_prompt(["first", 'second "quoted"'])
    assert json.loads(prompt) == {"messages": ["first", 'second "quoted"']}


def test_failed_or_invalid_outputs_are_reported_per_sample():
    provider = RecordingProvider({1: AIProviderError("timeout"), 2: "<b>not json</b>"})
    results = asyncio.run(run_samples(provider))

    assert results[0].error == "timeout"
    assert results[1].error == "invalid_response"
    assert results[1].raw == "<b>not json</b>"
    assert results[2].error is None
    assert len(results) == 20


def test_markdown_table_lists_every_sample_for_scoring():
    results = asyncio.run(run_samples(RecordingProvider({1: "<b>x</b>"})))
    table = markdown_table(results)
    rows = [
        line
        for line in table.splitlines()
        if line.startswith("| T") or line.startswith("| S")
    ]

    assert len(rows) == 20
    assert "&lt;b&gt;x&lt;/b&gt;" in rows[0]
    assert "no_actionable" in rows[1]
