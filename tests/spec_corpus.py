"""Parse Appendix A of SPEC.md into the corpus it describes.

SPEC.md is the source of truth for clause text (rule R2: every risk result must
show the exact clause, verbatim). Rather than trusting a hand transcription into
JSON, the tests re-read the appendix and compare. Any drift in either direction
fails the build.
"""

import re
from pathlib import Path

SPEC_PATH = Path(__file__).resolve().parent.parent / "SPEC.md"

STANDARD_HEADING = re.compile(r"^\*\*(STD-[A-Z]+-\d+)\s+·\s+(.+?)\*\*$")
CONTRACT_HEADING = re.compile(r"^\*\*(C-\d{3})\s+·\s+(.+?)\*\*\s+—\s+(.+?)$")
NOTE_LINE = re.compile(r"^\*Note:\s*(.+?)\*$")
TABLE_ROW = re.compile(r"^\|\s*(.+?)\s*\|\s*(.+?)\s*\|$")


def _appendix_a(text: str) -> str:
    start = text.index("## Appendix A — Corpus")
    end = text.index("## Appendix B", start)
    return text[start:end]


def parse_spec_corpus(spec_path: Path = SPEC_PATH) -> tuple[dict, dict]:
    """Return ``(standards, contracts)`` exactly as Appendix A spells them."""
    body = _appendix_a(spec_path.read_text(encoding="utf-8"))
    lines = body.splitlines()

    standards: dict[str, dict] = {}
    contracts: dict[str, dict] = {}
    current_contract: dict | None = None

    i = 0
    while i < len(lines):
        line = lines[i].strip()

        m = STANDARD_HEADING.match(line)
        if m:
            std_id, category = m.group(1), m.group(2)
            quote = lines[i + 1].strip()
            assert quote.startswith("> "), f"expected a quoted standard after {std_id}"
            standards[std_id] = {
                "id": std_id,
                "category": category,
                "text": quote[2:].strip(),
            }
            current_contract = None
            i += 2
            continue

        m = CONTRACT_HEADING.match(line)
        if m:
            contract_id, title, parties = m.group(1), m.group(2), m.group(3)
            current_contract = {
                "id": contract_id,
                "title": title,
                "parties": [p.strip() for p in parties.split("/")],
                "dataset_note": "",
                "clauses": [],
            }
            contracts[contract_id] = current_contract
            i += 1
            continue

        m = NOTE_LINE.match(line)
        if m and current_contract is not None:
            current_contract["dataset_note"] = m.group(1).strip()
            i += 1
            continue

        m = TABLE_ROW.match(line)
        if m and current_contract is not None:
            heading, clause_text = m.group(1), m.group(2)
            if heading != "Clause" and not set(heading) <= set("- :"):
                current_contract["clauses"].append(
                    {"heading": heading, "text": clause_text}
                )
            i += 1
            continue

        i += 1

    return standards, contracts
