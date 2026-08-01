"""Drive the JavaScript engine from pytest.

There is exactly one engine and it is written in JS (SPEC.md 2.2). The tests
run it under Node through tools/run_engine.js and assert on its JSON, so there
is no second implementation to drift.
"""

import json
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
RUNNER = REPO_ROOT / "tools" / "run_engine.js"

requires_node = pytest.mark.skipif(
    shutil.which("node") is None, reason="node is required to run the engine"
)


def run_engine(payload: dict | list, timeout: int = 60):
    """Assess one query, or a batch, in a single subprocess."""
    proc = subprocess.run(
        ["node", str(RUNNER)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=timeout,
        cwd=REPO_ROOT,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"engine failed: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


@lru_cache(maxsize=1)
def corpus() -> tuple[dict, dict]:
    data_dir = REPO_ROOT / "static" / "data"
    contracts = json.loads((data_dir / "contracts.json").read_text(encoding="utf-8"))
    standards = json.loads((data_dir / "standards.json").read_text(encoding="utf-8"))
    return contracts, standards


IN_SCOPE_CATEGORIES = ["Payment", "Termination", "Data Protection", "Confidentiality"]
CONTRACT_IDS = [f"C-{i:03d}" for i in range(1, 9)]
