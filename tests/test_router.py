"""Stage 1 — routing (SPEC.md Section 6).

The router's job is to be right or to ask. It is never allowed to guess
between two live candidates, and it is never allowed to invent a contract.
"""

import pytest

from tests.engine import requires_node, run_engine

pytestmark = requires_node


def route(query, **selections):
    return run_engine({"query": query, **selections})["routing"]


# --- 6.1 contract resolution -------------------------------------------------


def test_contract_resolved_by_explicit_id():
    r = route("What does C-005 say about payment?")
    assert r["contract_id"] == "C-005"
    assert r["contract_method"] == "explicit_id"


def test_contract_resolved_by_party_name():
    r = route("How long does CloudMinds have to report a breach?")
    assert r["contract_id"] == "C-003"
    assert r["contract_method"] == "fuzzy_name"


def test_contract_resolved_through_a_typo():
    """Levenshtein <= 2 on tokens of five characters or more."""
    r = route("what are the paymnet terms for BrightDsek?")
    assert r["contract_id"] == "C-001"


def test_contract_falls_back_to_the_dropdown():
    r = route("what are the payment terms?", contract_id="C-006")
    assert r["contract_id"] == "C-006"
    assert r["contract_method"] == "ui_selection"


def test_query_beats_the_dropdown():
    r = route("what does the EventPro agreement say about payment?", contract_id="C-002")
    assert r["contract_id"] == "C-004"


def test_unknown_contract_is_never_guessed():
    r = route("what are the payment terms?")
    assert r["contract_id"] is None
    assert r["needs_user_input"] is True


def test_unknown_contract_id_is_not_silently_accepted():
    r = route("what does C-099 say about payment?")
    assert r["contract_id"] is None


# --- 6.2 category resolution -------------------------------------------------


@pytest.mark.parametrize(
    "query,expected",
    [
        ("when is the invoice due?", "Payment"),
        ("can we walk away early?", "Termination"),
        ("is the data encrypted at rest?", "Data Protection"),
        ("how long does the NDA survive?", "Confidentiality"),
        ("what is the late fee?", "Payment"),
        ("is there a cure period?", "Termination"),
    ],
)
def test_category_from_synonyms(query, expected):
    r = route(f"{query} (C-004)")
    assert r["category"] == expected, r["category_scores"]


def test_category_typo_tolerance():
    r = route("what are the confidentialty rules in C-004?")
    assert r["category"] == "Confidentiality"


def test_near_tie_asks_the_user_instead_of_guessing():
    r = route("What are the confidentiality and data protection obligations in C-004?")
    assert r["category"] is None
    assert r["needs_user_input"] is True
    assert r["category_method"] == "ambiguous"

    offered = {c["category"] for c in r["category_candidates"]}
    assert offered == {"Confidentiality", "Data Protection"}


def test_a_ui_selection_breaks_the_tie():
    r = route(
        "What are the confidentiality and data protection obligations in C-004?",
        category="Confidentiality",
    )
    assert r["category"] == "Confidentiality"
    assert r["category_method"] == "ui_selection_breaks_tie"
    assert r["needs_user_input"] is False


def test_ambiguous_query_produces_a_clarification_result():
    result = run_engine(
        {"query": "What are the confidentiality and data protection obligations in C-004?"}
    )
    assert result["status"] == "NEEDS_CLARIFICATION"
    assert result["risk_level"] is None
    assert result["checks"] == []


# --- 6.3 sub-aspect resolution ----------------------------------------------

SUB_ASPECTS = [
    ("breach notification time", "C-003", "DP.C4"),
    ("how fast must they tell us about a breach", "C-003", "DP.C4"),
    ("encryption of stored data", "C-003", "DP.C3"),
    ("is the data at rest encrypted", "C-003", "DP.C3"),
    ("how much time to fix a breach", "C-006", "TERM.C3"),
    ("is there a cure period", "C-006", "TERM.C3"),
    ("can they end it for convenience", "C-004", "TERM.C1"),
    ("what is the confidentiality period", "C-007", "CONF.C2"),
    ("how long does it last", "C-007", "CONF.C2"),
    ("when do we pay", "C-001", "PAY.C1"),
    ("what is the payment window", "C-001", "PAY.C1"),
    ("what are the net terms", "C-001", "PAY.C1"),
]


@pytest.mark.parametrize("phrase,contract_id,check_id", SUB_ASPECTS)
def test_sub_aspect_targets_a_specific_check(phrase, contract_id, check_id):
    r = route(f"{phrase} in {contract_id}?")
    assert r["sub_aspect"] == check_id, r["trace"]


def test_sub_aspect_leads_the_verdict():
    result = run_engine({"query": "what is the breach notification time in C-003?"})
    sub = result["sub_aspect"]
    assert sub["check_id"] == "DP.C4"
    assert sub["status"] == "ASSESSED"
    assert sub["outcome"] == "MEDIUM"
    # The whole-clause assessment is still there underneath it.
    assert result["risk_level"] == "HIGH"


def test_sub_aspect_nei_does_not_infer_from_silence():
    """C-004's payment clause says nothing about late fees. Say that."""
    result = run_engine({"query": "what is the late fee under the EventPro agreement?"})
    assert result["contract_id"] == "C-004"
    assert result["category"] == "Payment"

    sub = result["sub_aspect"]
    assert sub["check_id"] == "PAY.C4"
    assert sub["status"] == "NOT_ENOUGH_INFORMATION"
    assert sub["outcome"] is None
    assert "does not address" in sub["message"]

    # The overall clause risk is still reported alongside it.
    assert result["status"] == "ASSESSED"
    assert result["risk_level"] == "LOW"


def test_routing_trace_is_human_readable():
    r = route("what is the breach notification time in C-003?")
    assert any("C-003" in line for line in r["trace"])
    assert any("DP.C4" in line for line in r["trace"])
