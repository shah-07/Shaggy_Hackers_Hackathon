"""The optional language layer and its guard (SPEC.md Section 10).

The layer may only rephrase a reason string that the rule engine already
produced. It cannot reach a decision. What is tested here is the guard: a
rewrite that changes a number, drops a number, runs long, or starts giving
advice is discarded and the deterministic text is restored.
"""

import json
import os
import re
import subprocess

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.config import Settings
from app.db import Database
from app.rephrase import build_user_message, numeric_tokens, validate
from tests.engine import REPO_ROOT, requires_node

client = TestClient(main.app)

ORIGINAL = (
    "The contract gives 15 calendar days, half the 30 calendar days in STD-PAY-01."
)


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "db", Database(str(tmp_path / "test.db")))


# --- The guard ---------------------------------------------------------------


def test_a_faithful_rewrite_is_accepted():
    ok, why = validate(
        ORIGINAL,
        "Payment is due in 15 calendar days. STD-PAY-01 asks for 30 calendar days.",
    )
    assert ok, why


def test_an_invented_number_is_rejected():
    ok, why = validate(
        ORIGINAL,
        "The contract gives 15 calendar days, 50% of the 30 calendar days in STD-PAY-01.",
    )
    assert not ok
    assert "invented" in why


def test_a_changed_number_is_rejected():
    ok, why = validate(
        ORIGINAL, "The contract gives 45 calendar days against the 30 in STD-PAY-01."
    )
    assert not ok


def test_a_dropped_number_is_rejected():
    ok, why = validate(ORIGINAL, "The contract gives less time than the standard asks for.")
    assert not ok
    assert "dropped" in why


def test_an_overlong_rewrite_is_rejected():
    ok, why = validate(ORIGINAL, f"{ORIGINAL} {'Restating the same point. ' * 12}")
    assert not ok
    assert "too long" in why


@pytest.mark.parametrize(
    "word", ["recommend", "should", "advise", "legal", "lawful", "compliant"]
)
def test_advisory_language_is_rejected(word):
    ok, why = validate(
        ORIGINAL,
        f"The contract gives 15 calendar days versus 30 in STD-PAY-01, so you {word} act.",
    )
    assert not ok
    assert "advisory" in why


def test_an_empty_rewrite_is_rejected():
    assert validate(ORIGINAL, "")[0] is False
    assert validate(ORIGINAL, "   ")[0] is False


def test_standard_ids_are_not_read_as_numbers():
    """STD-PAY-01 and PAY.C1 are names. Only quantities count."""
    assert numeric_tokens("STD-PAY-01 and PAY.C1 and DP.C4") == []
    assert numeric_tokens("15 calendar days vs 30") == [15.0, 30.0]


def test_a_swapped_standard_id_is_rejected():
    ok, why = validate(
        ORIGINAL, "The contract gives 15 calendar days, half the 30 in STD-PAY-02."
    )
    assert not ok
    assert "identifier" in why


def test_a_dropped_standard_id_is_rejected():
    """R3: the result must keep naming the standard it was measured against."""
    ok, why = validate(
        ORIGINAL, "The contract gives 15 calendar days, half the 30 days required."
    )
    assert not ok
    assert "identifier" in why


def test_only_the_narrative_is_sent_never_the_contract():
    message = build_user_message(
        {
            "reason": ORIGINAL,
            "checks": [
                {"label": "Payment window", "expected": "at least 30 days", "found": "15 days"}
            ],
            "standard_id": "STD-PAY-01",
        }
    )
    assert "The Customer must pay" not in message
    assert "Payment window" in message
    assert "STD-PAY-01" in message


# --- The endpoint ------------------------------------------------------------


def test_layer_is_off_by_default():
    body = client.options("/api/rephrase").json()
    assert body["enabled"] is False
    assert body["reason"] == "switched off in configuration"


def test_disabled_layer_returns_the_deterministic_text():
    body = client.post("/api/rephrase", json={"reason": ORIGINAL}).json()
    assert body["rewritten"] is False
    assert body["text"] == ORIGINAL


def test_configured_but_keyless_reports_why(monkeypatch):
    monkeypatch.setattr(
        main, "settings", Settings(llm_enabled=True, llm_api_key="", llm_model="")
    )
    import app.rephrase as rephrase_module

    monkeypatch.setattr(rephrase_module, "settings", main.settings)

    body = client.options("/api/rephrase").json()
    assert body["enabled"] is False
    assert body["reason"] == "no API key configured"


def test_provider_failure_falls_back_silently(monkeypatch):
    """A dead provider must not break the app or surface an error."""
    import asyncio

    import app.rephrase as rephrase_module

    monkeypatch.setattr(
        rephrase_module,
        "settings",
        Settings(llm_enabled=True, llm_api_key="k", llm_model="m"),
    )

    class Boom:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            raise ConnectionError("provider is down")

    monkeypatch.setattr(rephrase_module.httpx, "AsyncClient", lambda **kw: Boom())

    result = asyncio.run(rephrase_module.rephrase({"reason": ORIGINAL}))
    assert result["rewritten"] is False
    assert result["text"] == ORIGINAL


def test_a_number_altering_provider_response_is_rejected(monkeypatch):
    """The live rejection demo, driven end to end through the proxy."""
    import asyncio

    import app.rephrase as rephrase_module

    monkeypatch.setattr(
        rephrase_module,
        "settings",
        Settings(llm_enabled=True, llm_api_key="k", llm_model="m"),
    )

    class Response:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [
                    {
                        "message": {
                            "content": "The contract allows 45 calendar days, "
                            "against the 30 calendar days in STD-PAY-01."
                        }
                    }
                ]
            }

    class Fake:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            return Response()

    monkeypatch.setattr(rephrase_module.httpx, "AsyncClient", lambda **kw: Fake())

    result = asyncio.run(rephrase_module.rephrase({"reason": ORIGINAL}))
    assert result["rewritten"] is False
    assert result["text"] == ORIGINAL
    assert "invented" in result["reason"]


# --- The client-side guard must agree with the server-side one ---------------

CLIENT_CASES = [
    ("Payment is due in 15 calendar days; STD-PAY-01 asks 30 calendar days.", True),
    ("The contract gives 15 days, 50% of the 30 days in STD-PAY-01.", False),
    ("The contract gives 45 days against 30 in STD-PAY-01.", False),
    ("The contract gives less time than required.", False),
    ("15 days vs 30 days: we recommend renegotiating.", False),
    ("The contract gives 15 days, half the 30 days in STD-PAY-02.", False),
    ("The contract gives 15 days, half the 30 days required.", False),
]


@requires_node
def test_client_and_server_guards_agree():
    script = """
    import { validateRewrite } from "./static/js/llm.js";
    const original = process.env.CG_ORIGINAL;
    const cases = JSON.parse(process.env.CG_CASES);
    console.log(JSON.stringify(cases.map((c) => validateRewrite(original, c).ok)));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        timeout=30,
        env={
            **os.environ,
            "CG_ORIGINAL": ORIGINAL,
            "CG_CASES": json.dumps([c for c, _ in CLIENT_CASES]),
        },
    )
    assert proc.returncode == 0, proc.stderr

    client_verdicts = json.loads(proc.stdout)
    server_verdicts = [validate(ORIGINAL, c)[0] for c, _ in CLIENT_CASES]
    expected = [ok for _, ok in CLIENT_CASES]

    assert client_verdicts == expected
    assert server_verdicts == expected


BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.S)
LINE_COMMENT = re.compile(r"//.*?$", re.M)


def test_the_engine_cannot_reach_the_language_layer():
    """R1, again: llm.js imports from the engine, never the other way round.

    Comments are stripped first — the engine is allowed to *mention* the guard,
    it is just not allowed to call it.
    """
    engine_dir = REPO_ROOT / "static" / "js" / "engine"
    for path in engine_dir.glob("*.js"):
        code = LINE_COMMENT.sub("", BLOCK_COMMENT.sub("", path.read_text(encoding="utf-8")))
        lowered = code.lower()
        assert "llm" not in lowered, path.name
        assert "rephrase" not in lowered, path.name

        # Every import must stay inside the engine directory.
        for target in re.findall(r"""from\s+["']([^"']+)["']""", code):
            assert target.startswith("./"), f"{path.name} imports {target}"
            assert "/" not in target[2:], f"{path.name} imports outside the engine"
