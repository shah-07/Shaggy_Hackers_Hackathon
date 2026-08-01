"""The 32-cell golden matrix (SPEC.md Section 9) plus the public questions.

Every cell must pass. A red cell here means the engine changed its mind about
a contract, which is the one failure mode this project cannot ship with.
"""

import json
from functools import lru_cache

import pytest

from tests.engine import CONTRACT_IDS, IN_SCOPE_CATEGORIES, requires_node, run_engine

pytestmark = requires_node

# SPEC.md Section 9 — contract × category → expected risk level.
GOLDEN = {
    "C-001": {"Payment": "MEDIUM", "Termination": "LOW", "Data Protection": "NEI", "Confidentiality": "NEI"},
    "C-002": {"Payment": "HIGH", "Termination": "HIGH", "Data Protection": "NEI", "Confidentiality": "HIGH"},
    "C-003": {"Payment": "NEI", "Termination": "NEI", "Data Protection": "HIGH", "Confidentiality": "NEI"},
    "C-004": {"Payment": "LOW", "Termination": "LOW", "Data Protection": "NEI", "Confidentiality": "LOW"},
    "C-005": {"Payment": "HIGH", "Termination": "MEDIUM", "Data Protection": "NEI", "Confidentiality": "NEI"},
    "C-006": {"Payment": "LOW", "Termination": "HIGH", "Data Protection": "LOW", "Confidentiality": "NEI"},
    "C-007": {"Payment": "MEDIUM", "Termination": "NEI", "Data Protection": "NEI", "Confidentiality": "HIGH"},
    "C-008": {"Payment": "LOW", "Termination": "HIGH", "Data Protection": "NEI", "Confidentiality": "LOW"},
}

CELLS = [(c, cat) for c in CONTRACT_IDS for cat in IN_SCOPE_CATEGORIES]


@lru_cache(maxsize=1)
def matrix_results() -> dict:
    """One subprocess for all 32 cells."""
    payload = [{"contract_id": c, "category": cat} for c, cat in CELLS]
    results = run_engine(payload)
    return {(c, cat): r for (c, cat), r in zip(CELLS, results)}


@pytest.mark.parametrize("contract_id,category", CELLS)
def test_golden_cell(contract_id, category):
    result = matrix_results()[(contract_id, category)]
    expected = GOLDEN[contract_id][category]

    if expected == "NEI":
        assert result["status"] == "NOT_ENOUGH_INFORMATION", result.get("reason")
        assert result["risk_level"] == "NOT_ENOUGH_INFORMATION"
        assert result["checks"] == []
    else:
        assert result["status"] == "ASSESSED", result.get("message")
        assert result["risk_level"] == expected, (
            f"{contract_id}/{category}: expected {expected}, "
            f"got {result['risk_level']} — {result['reason']}"
        )


@pytest.mark.parametrize("contract_id,category", CELLS)
def test_every_result_carries_its_evidence(contract_id, category):
    """R2 and R3: verbatim clause text and the standard, on every result."""
    result = matrix_results()[(contract_id, category)]

    assert result["standard"]["id"]
    assert result["standard"]["text"]
    assert result["human_review"] == "REQUIRED"
    assert result["trace_id"].startswith("cg_")

    if result["status"] == "ASSESSED":
        assert result["evidence"]["clause_text"]
        assert result["evidence"]["retrieval_score"] > 0
        for row in result["checks"]:
            assert row["explanation"]


def test_no_llm_reachable_from_the_engine():
    """R1: nothing in the engine may call out to a model or the network."""
    from pathlib import Path

    engine_dir = Path(__file__).resolve().parent.parent / "static" / "js" / "engine"
    forbidden = ("fetch(", "XMLHttpRequest", "WebSocket", "import(", "llm", "openai")
    for path in engine_dir.glob("*.js"):
        source = path.read_text(encoding="utf-8").lower()
        for needle in forbidden:
            assert needle.lower() not in source, f"{path.name} references {needle}"


# --- Section 9.1: public questions that fall inside the supported scope -------

PUBLIC_QUESTIONS = [
    {
        "id": "PQ-02",
        "query": "How many days does the Customer have to pay an invoice under the BrightDesk agreement?",
        "contract_id": "C-001",
        "category": "Payment",
        "risk_level": "MEDIUM",
        "sub_aspect": "PAY.C1",
        "sub_outcome": "MEDIUM",
    },
    {
        "id": "PQ-04",
        "query": "What is the breach notification time in the CloudMinds addendum?",
        "contract_id": "C-003",
        "category": "Data Protection",
        "risk_level": "HIGH",
        "sub_aspect": "DP.C4",
        "sub_outcome": "MEDIUM",
    },
    {
        "id": "PQ-05",
        "query": "Does CloudMinds require encryption of stored data?",
        "contract_id": "C-003",
        "category": "Data Protection",
        "risk_level": "HIGH",
        "sub_aspect": "DP.C3",
        "sub_outcome": "HIGH",
    },
    {
        "id": "PQ-06",
        "query": "Can either party terminate the EventPro agreement for convenience?",
        "contract_id": "C-004",
        "category": "Termination",
        "risk_level": "LOW",
        "sub_aspect": "TERM.C1",
        "sub_outcome": "PASS",
    },
    {
        "id": "PQ-10",
        "query": "Does SecureLink give the party in breach time to fix the problem?",
        "contract_id": "C-006",
        "category": "Termination",
        "risk_level": "HIGH",
        "sub_aspect": "TERM.C3",
        "sub_outcome": "HIGH",
    },
    {
        "id": "PQ-11",
        "query": "How long does the confidentiality period last in the Freelance Development Agreement?",
        "contract_id": "C-007",
        "category": "Confidentiality",
        "risk_level": "HIGH",
        "sub_aspect": "CONF.C2",
        "sub_outcome": "HIGH",
    },
]


@lru_cache(maxsize=1)
def public_question_results() -> dict:
    results = run_engine([{"query": q["query"]} for q in PUBLIC_QUESTIONS])
    return {q["id"]: r for q, r in zip(PUBLIC_QUESTIONS, results)}


@pytest.mark.parametrize("question", PUBLIC_QUESTIONS, ids=lambda q: q["id"])
def test_public_question(question):
    """Natural-language question in, correct routing and risk level out."""
    result = public_question_results()[question["id"]]

    assert result["contract_id"] == question["contract_id"], result["routing"]["trace"]
    assert result["category"] == question["category"], result["routing"]["trace"]
    assert result["status"] == "ASSESSED", result.get("message")
    assert result["risk_level"] == question["risk_level"], result["reason"]

    assert result["sub_aspect"] is not None, "sub-aspect routing missed"
    assert result["sub_aspect"]["check_id"] == question["sub_aspect"]
    assert result["sub_aspect"]["outcome"] == question["sub_outcome"]


def test_mi_02_returns_not_enough_information():
    """MI-02: C-007 has no termination clause. The engine must say so."""
    result = run_engine(
        {"query": "How much notice is needed to end the Freelance Development Agreement?"}
    )
    assert result["contract_id"] == "C-007"
    assert result["category"] == "Termination"
    assert result["status"] == "NOT_ENOUGH_INFORMATION"
    assert result["risk_level"] == "NOT_ENOUGH_INFORMATION"
    assert result["checks"] == []
    assert result["dataset_note"] == "This excerpt does not include a termination clause."


# --- Section 9.2: everything outside the four supported categories -----------

OUT_OF_SCOPE = [
    {"id": "PQ-01", "contract_id": "C-001", "category": "Automatic Renewal"},
    {"id": "PQ-03", "contract_id": "C-002", "category": "Intellectual Property"},
    {"id": "PQ-07", "contract_id": "C-005", "category": "Intellectual Property"},
    {"id": "PQ-08", "contract_id": "C-006", "category": "Limitation of Liability"},
    {"id": "PQ-09", "contract_id": "C-007", "category": "Intellectual Property"},
    {"id": "PQ-12", "contract_id": "C-008", "category": "Automatic Renewal"},
    {"id": "MI-01", "contract_id": "C-004", "category": "Automatic Renewal"},
    {"id": "MI-03", "contract_id": "C-008", "category": "Limitation of Liability"},
]


@lru_cache(maxsize=1)
def out_of_scope_results() -> dict:
    payload = [
        {"contract_id": q["contract_id"], "category": q["category"]} for q in OUT_OF_SCOPE
    ]
    return {q["id"]: r for q, r in zip(OUT_OF_SCOPE, run_engine(payload))}


@pytest.mark.parametrize("question", OUT_OF_SCOPE, ids=lambda q: q["id"])
def test_out_of_scope_category(question):
    result = out_of_scope_results()[question["id"]]

    assert result["status"] == "CATEGORY_NOT_SUPPORTED"
    assert result["risk_level"] is None
    assert result["checks"] == []
    assert "four clause categories" in result["message"]
    # The standard is still shown for reference (R3).
    assert result["standard"]["text"]
    assert result["standard"]["in_scope"] is False


def test_out_of_scope_never_invents_a_risk_level():
    for result in out_of_scope_results().values():
        assert result["risk_level"] is None
        assert result["reason"] == ""
        assert json.dumps(result).count('"outcome"') == 0
