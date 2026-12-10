import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "load_test.py"
spec = importlib.util.spec_from_file_location("load_test", SCRIPT)
load_test = importlib.util.module_from_spec(spec)
spec.loader.exec_module(load_test)


def test_percentile_uses_nearest_rank():
    values = [float(value) for value in range(1, 101)]
    assert load_test.percentile(values, 50) == 50
    assert load_test.percentile(values, 95) == 95
    assert load_test.percentile(values, 100) == 100
    assert load_test.percentile([7.0], 99) == 7
    assert load_test.percentile([], 95) is None


def test_recorder_counts_failures_by_outcome():
    recorder = load_test.Recorder()
    recorder.add("GET messages", 0.010, 200, True)
    recorder.add("GET messages", 0.030, 500, False)
    recorder.add("GET messages", 0.020, "ReadTimeout", False)

    row = recorder.summary(2)["GET messages"]

    assert row["requests"] == 3
    assert row["errors"] == 2
    assert row["error_codes"] == {"500": 1, "ReadTimeout": 1}
    assert row["rps"] == 1.5
    assert row["p50_ms"] == 20
    assert row["max_ms"] == 30


def test_markdown_lists_each_request():
    recorder = load_test.Recorder()
    recorder.add("POST message", 0.1, 201, True)

    table = load_test.markdown(recorder.summary(1))

    assert "| POST message | 1 | 0 | 1.0 | 100.0 | 100.0 | 100.0 | 100.0 |" in table


def test_stack_origin_matches_the_base_url():
    stack = load_test.Stack("http://lt-api:8000")
    assert stack.origin == "http://lt-api:8000"


def test_guard_refuses_supabase():
    with pytest.raises(SystemExit):
        load_test.guard("postgresql://user:pw@db.abc.supabase.co:5432/postgres")
    load_test.guard("postgresql://postgres:postgres@lt-db:5432/postgres")
