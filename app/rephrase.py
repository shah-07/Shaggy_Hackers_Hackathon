"""Optional rephrasing proxy.

Exists so an API key never reaches the browser. It forwards a computed reason
string and the failing check labels — never the contract — to an
OpenAI-compatible endpoint, and applies the same validation as the client so
the guard holds even if the front end is bypassed.
"""

import logging
import re

import httpx

from app.config import settings

log = logging.getLogger("clause_guard.rephrase")

SYSTEM_PROMPT = (
    "Rewrite the following assessment in plain English. Do not add, remove, or "
    "change any number, date, duration, percentage, or standard ID. Do not add "
    "opinions or recommendations. Return only the rewritten text."
)

NUMBER = re.compile(r"\d+(?:\.\d+)?")
IDENTIFIER = re.compile(r"\bSTD-[A-Z]+-\d+\b|\b[A-Z]+\.C\d+[a-z]?\b")
ADVISORY = re.compile(
    r"\b(recommend|recommends|recommended|should|advise|advises|advice|legal|lawful|compliant)\b",
    re.I,
)
MAX_LENGTH_RATIO = 2.5


def numeric_tokens(text: str) -> list[float]:
    """Quantities only. STD-PAY-01 and PAY.C1 are names, not numbers."""
    return [float(t) for t in NUMBER.findall(IDENTIFIER.sub(" ", text or ""))]


def identifiers(text: str) -> set[str]:
    return set(IDENTIFIER.findall(text or ""))


def validate(original: str, candidate: str) -> tuple[bool, str]:
    """Same rules as static/js/llm.js. Returns (ok, reason_when_rejected)."""
    if not candidate or not candidate.strip():
        return False, "empty response"

    before, after = numeric_tokens(original), numeric_tokens(candidate)
    invented = [n for n in after if n not in before]
    if invented:
        return False, f"invented number(s): {invented}"

    missing = [n for n in before if n not in after]
    if missing:
        return False, f"dropped number(s): {missing}"

    ids_before, ids_after = identifiers(original), identifiers(candidate)
    for identifier in ids_before - ids_after:
        return False, f"dropped identifier: {identifier}"
    for identifier in ids_after - ids_before:
        return False, f"invented identifier: {identifier}"

    if len(candidate) > len(original) * MAX_LENGTH_RATIO:
        return False, "output too long"

    match = ADVISORY.search(candidate)
    if match:
        return False, f'advisory language: "{match.group(0)}"'

    return True, ""


def build_user_message(payload: dict) -> str:
    lines = [payload.get("reason", "")]
    for check in payload.get("checks", []) or []:
        lines.append(
            f"- {check.get('label')}: expected {check.get('expected')}, "
            f"found {check.get('found')}"
        )
    if payload.get("standard_id"):
        lines.append(f"Standard: {payload['standard_id']}")
    return "\n".join(line for line in lines if line)


async def rephrase(payload: dict) -> dict:
    """Return ``{"text": ..., "rewritten": bool, "reason": ...}``.

    Any failure — no key, network error, bad response, failed validation —
    returns the original deterministic text. This function never raises.
    """
    original = payload.get("reason") or ""

    if not settings.llm_active:
        return {"text": original, "rewritten": False, "reason": "layer disabled"}

    body = {
        "model": settings.llm_model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": build_user_message(payload)},
        ],
        "temperature": 0,
    }

    try:
        async with httpx.AsyncClient(timeout=settings.llm_timeout_s) as client:
            response = await client.post(
                f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {settings.llm_api_key}"},
                json=body,
            )
            response.raise_for_status()
            candidate = response.json()["choices"][0]["message"]["content"].strip()
    except Exception as error:  # noqa: BLE001 — any failure falls back silently
        log.warning("rephrase failed, using deterministic text: %s", error)
        return {"text": original, "rewritten": False, "reason": "provider error"}

    ok, why = validate(original, candidate)
    if not ok:
        log.warning("rephrase rejected: %s", why)
        return {"text": original, "rewritten": False, "reason": why}

    return {"text": candidate, "rewritten": True, "reason": None}
