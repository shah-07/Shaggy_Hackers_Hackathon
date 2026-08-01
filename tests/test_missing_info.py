"""The anti-fabrication suite (SPEC.md 9.3).

Two guards, both mechanical:

1. For every NOT_ENOUGH_INFORMATION cell, the text the system *wrote* contains
   no number at all. There is no clause to quote, so any digit would be
   invented.
2. For every assessed cell, every number the system wrote traces back to
   either a fact the extractor pulled out of the clause (with a character
   span) or a threshold published in rules.json. Nothing else.

Verbatim quoted material — the clause text and the standard text — is excluded
from both guards. Reproducing the source exactly is the point of R2 and R3, not
a fabrication risk.
"""

import json
import re
from functools import lru_cache
from pathlib import Path

import pytest

from tests.engine import CONTRACT_IDS, IN_SCOPE_CATEGORIES, requires_node, run_engine
from tests.test_golden import GOLDEN

pytestmark = requires_node

RULES = json.loads(
    (Path(__file__).resolve().parent.parent / "static" / "data" / "rules.json").read_text(
        encoding="utf-8"
    )
)

NUMBER = re.compile(r"\d+(?:\.\d+)?")

# Identifiers are names, not quantities: STD-CONF-01, PAY.C1, TERM.C2a, DP.C4.
IDENTIFIER = re.compile(r"\bSTD-[A-Z]+-\d+\b|\b[A-Z]+\.C\d+[a-z]?\b")


def strip_identifiers(text: str) -> str:
    return IDENTIFIER.sub(" ", text)

NEI_CELLS = [
    (c, cat)
    for c in CONTRACT_IDS
    for cat in IN_SCOPE_CATEGORIES
    if GOLDEN[c][cat] == "NEI"
]
ASSESSED_CELLS = [
    (c, cat)
    for c in CONTRACT_IDS
    for cat in IN_SCOPE_CATEGORIES
    if GOLDEN[c][cat] != "NEI"
]


def generated_prose(result: dict) -> list[str]:
    """Every string the system composed itself, and nothing it merely quoted."""
    chunks = [result.get("message") or "", result.get("reason") or ""]

    for row in result.get("checks", []):
        chunks += [
            row.get("explanation") or "",
            row.get("found") or "",
            row.get("expected") or "",
        ]

    for note in result.get("coverage_notes", []):
        chunks.append(note.get("text") or "")

    sub = result.get("sub_aspect")
    if sub:
        chunks += [
            sub.get("message") or "",
            sub.get("explanation") or "",
            sub.get("found") or "",
            sub.get("expected") or "",
        ]

    return [strip_identifiers(c) for c in chunks if c]


@lru_cache(maxsize=1)
def all_results() -> dict:
    cells = NEI_CELLS + ASSESSED_CELLS
    payload = [{"contract_id": c, "category": cat} for c, cat in cells]
    return {cell: r for cell, r in zip(cells, run_engine(payload))}


def permitted_numbers(result: dict) -> set[float]:
    """Facts extracted from the clause, plus thresholds published in rules.json."""
    allowed: set[float] = set()

    for value in (result.get("facts") or {}).values():
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            allowed.add(float(value))

    category_rules = RULES["categories"].get(result.get("category"), {})
    for check in category_rules.get("checks", []):
        for key in ("required", "allowed"):
            if isinstance(check.get(key), (int, float)):
                allowed.add(float(check[key]))
        for band in check.get("bands", []) or []:
            if isinstance(band.get("max"), (int, float)):
                allowed.add(float(band["max"]))

    # Any number the clause itself states is quotable by definition.
    evidence = result.get("evidence") or {}
    for source in evidence.get("sources", []) or []:
        for token in NUMBER.findall(source.get("clause_text", "")):
            allowed.add(float(token))

    return allowed


@pytest.mark.parametrize("contract_id,category", NEI_CELLS)
def test_nei_response_states_no_numbers(contract_id, category):
    result = all_results()[(contract_id, category)]
    assert result["status"] == "NOT_ENOUGH_INFORMATION"

    for chunk in generated_prose(result):
        found = NUMBER.findall(chunk)
        assert not found, (
            f"{contract_id}/{category}: NEI response invented number(s) "
            f"{found} in: {chunk!r}"
        )


@pytest.mark.parametrize("contract_id,category", NEI_CELLS)
def test_nei_response_carries_no_facts_or_checks(contract_id, category):
    result = all_results()[(contract_id, category)]
    assert result["checks"] == []
    assert result["facts"] == {}
    assert result["evidence"] is None
    assert result["risk_level"] == "NOT_ENOUGH_INFORMATION"
    # The standard is still offered for reference, per R3.
    assert result["standard"]["text"]


@pytest.mark.parametrize("contract_id,category", ASSESSED_CELLS)
def test_assessed_prose_only_uses_traceable_numbers(contract_id, category):
    result = all_results()[(contract_id, category)]
    allowed = permitted_numbers(result)

    for chunk in generated_prose(result):
        for token in NUMBER.findall(chunk):
            assert float(token) in allowed, (
                f"{contract_id}/{category}: {token} appears in generated text but is "
                f"neither an extracted fact nor a published threshold — {chunk!r}"
            )


@pytest.mark.parametrize("contract_id,category", ASSESSED_CELLS)
def test_every_extracted_fact_points_at_real_text(contract_id, category):
    """A fact without a valid span is a fact without provenance."""
    result = all_results()[(contract_id, category)]
    clauses = {
        s["clause_heading"]: s["clause_text"] for s in result["evidence"]["sources"]
    }

    for name, entry in (result.get("fact_meta") or {}).items():
        if entry is None:
            assert result["facts"][name] is None
            continue

        source = clauses[entry["source_heading"]]
        start, end = entry["span"]
        assert 0 <= start < end <= len(source)
        assert source[start:end] == entry["matched_text"]


def test_null_facts_never_become_a_risk():
    """R4: an unextractable fact produces NOT_ADDRESSED, never an assumption."""
    for (contract_id, category), result in all_results().items():
        if result["status"] != "ASSESSED":
            continue
        for row in result["checks"]:
            if row["found"] == "not addressed in the clause":
                assert row["outcome"] in ("NOT_ADDRESSED", "HIGH"), (
                    f"{contract_id}/{category}/{row['id']}"
                )
                if row["outcome"] == "HIGH":
                    # Only a required protection may be scored on absence, and
                    # the check must declare that intent in rules.json.
                    check = next(
                        c
                        for c in RULES["categories"][category]["checks"]
                        if c["id"] == row["id"]
                    )
                    assert check.get("missing_outcome") == "HIGH"
