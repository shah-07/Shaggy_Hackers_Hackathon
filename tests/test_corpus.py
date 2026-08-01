"""R2 guard: the shipped corpus must match Appendix A character for character."""

import hashlib
import json
from pathlib import Path

import pytest

from tests.spec_corpus import parse_spec_corpus

DATA_DIR = Path(__file__).resolve().parent.parent / "static" / "data"

SPEC_STANDARDS, SPEC_CONTRACTS = parse_spec_corpus()
STANDARDS = json.loads((DATA_DIR / "standards.json").read_text(encoding="utf-8"))
CONTRACTS = json.loads((DATA_DIR / "contracts.json").read_text(encoding="utf-8"))


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def test_spec_parse_found_the_whole_appendix():
    assert len(SPEC_STANDARDS) == 7
    assert len(SPEC_CONTRACTS) == 8
    assert sum(len(c["clauses"]) for c in SPEC_CONTRACTS.values()) == 33


def test_no_extra_or_missing_standards():
    assert set(STANDARDS) == set(SPEC_STANDARDS)


def test_no_extra_or_missing_contracts():
    assert set(CONTRACTS) == set(SPEC_CONTRACTS)


@pytest.mark.parametrize("std_id", sorted(SPEC_STANDARDS))
def test_standard_text_is_verbatim(std_id):
    shipped, expected = STANDARDS[std_id], SPEC_STANDARDS[std_id]
    assert sha(shipped["text"]) == sha(expected["text"]), f"{std_id} text drifted"
    assert shipped["category"] == expected["category"]
    assert shipped["id"] == std_id


@pytest.mark.parametrize("contract_id", sorted(SPEC_CONTRACTS))
def test_contract_is_verbatim(contract_id):
    shipped, expected = CONTRACTS[contract_id], SPEC_CONTRACTS[contract_id]
    assert shipped["title"] == expected["title"]
    assert shipped["parties"] == expected["parties"]
    assert shipped["dataset_note"] == expected["dataset_note"]

    shipped_clauses = [(c["heading"], c["text"]) for c in shipped["clauses"]]
    expected_clauses = [(c["heading"], c["text"]) for c in expected["clauses"]]
    assert len(shipped_clauses) == len(expected_clauses)
    for (s_head, s_text), (e_head, e_text) in zip(shipped_clauses, expected_clauses):
        assert s_head == e_head
        assert sha(s_text) == sha(e_text), f"{contract_id} · {e_head} text drifted"


def test_in_scope_flags():
    in_scope = {k for k, v in STANDARDS.items() if v["in_scope"]}
    assert in_scope == {"STD-PAY-01", "STD-TERM-01", "STD-DP-01", "STD-CONF-01"}


def test_every_clause_category_has_a_standard():
    categories = {s["category"] for s in STANDARDS.values()}
    for contract in CONTRACTS.values():
        for clause in contract["clauses"]:
            assert clause["category"] in categories, clause["heading"]
