"""Trace IDs, stage timings, and the benchmark harness."""

import json
import subprocess

import pytest

from tests.engine import REPO_ROOT, requires_node, run_engine

pytestmark = requires_node

STAGES = ["route", "retrieve", "extract", "evaluate", "total"]


@pytest.fixture(scope="module")
def sample():
    return run_engine({"query": "what is the breach notification time in C-003?"})


def test_every_result_has_a_unique_trace_id():
    results = run_engine(
        [{"contract_id": "C-001", "category": "Payment"} for _ in range(20)]
    )
    ids = [r["trace_id"] for r in results]
    assert all(i.startswith("cg_") and len(i) == 9 for i in ids)
    assert len(set(ids)) == len(ids), "trace IDs collided"


def test_trace_id_can_be_pinned_for_reproducible_runs(sample):
    pinned = run_engine({"contract_id": "C-001", "category": "Payment", "trace_id": "cg_fixed"})
    assert pinned["trace_id"] == "cg_fixed"
    assert sample["trace_id"] != "cg_fixed"


def test_timings_cover_every_stage(sample):
    for stage in STAGES:
        assert stage in sample["timings_ms"], stage
        assert sample["timings_ms"][stage] >= 0


def test_stage_timings_are_consistent_with_the_total(sample):
    stages = sample["timings_ms"]
    parts = sum(stages[s] for s in STAGES if s != "total")
    assert parts <= stages["total"] + 0.5


def test_nei_result_still_reports_timings_and_a_trace():
    result = run_engine({"contract_id": "C-007", "category": "Termination"})
    assert result["status"] == "NOT_ENOUGH_INFORMATION"
    assert result["trace_id"].startswith("cg_")
    assert result["timings_ms"]["total"] >= 0


def test_routing_trace_explains_each_decision(sample):
    trace = sample["routing"]["trace"]
    assert trace, "the router produced no trace"
    assert all(isinstance(line, str) and line for line in trace)


def test_retrieval_ranking_is_exposed(sample):
    retrieval = sample["retrieval"]
    assert retrieval["method"] == "bm25+synonym"
    assert retrieval["params"]["k1"] == 1.5
    assert retrieval["params"]["b"] == 0.75

    ranks = [row["rank"] for row in retrieval["ranked"]]
    assert ranks == sorted(ranks)
    scores = [row["score"] for row in retrieval["ranked"]]
    assert scores == sorted(scores, reverse=True)


def test_absence_signals_are_reported_for_audit():
    result = run_engine({"contract_id": "C-001", "category": "Data Protection"})
    signals = result["retrieval"]["signals"]
    assert signals["declared_clause_present"] is False
    assert signals["score_above_floor"] is False
    assert signals["agree_absent"] is True
    assert signals["floor"] == 2.0


def test_benchmark_reports_percentiles_and_throughput():
    proc = subprocess.run(
        ["node", "tools/benchmark.js", "--runs", "400", "--warmup", "50", "--json"],
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr

    report = json.loads(proc.stdout)
    assert report["runs"] == 400
    assert report["qps"] > 0
    for stage in STAGES:
        assert report["stages"][stage]["p95"] >= report["stages"][stage]["p50"]

    # The benchmark must exercise both the assessed and the NEI paths.
    assert report["statuses"]["ASSESSED"] > 0
    assert report["statuses"]["NOT_ENOUGH_INFORMATION"] > 0
