"""Backend surface: health, static hosting, and the review-session store."""

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.db import Database

client = TestClient(main.app)


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    """Every test gets its own database file."""
    database = Database(str(tmp_path / "test.db"))
    monkeypatch.setattr(main, "db", database)
    return database


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["version"]


def test_serves_the_app_shell():
    r = client.get("/")
    assert r.status_code == 200
    assert "Contract Reader" in r.text


def test_serves_the_corpus():
    r = client.get("/data/contracts.json")
    assert r.status_code == 200
    assert "C-001" in r.json()


# --- Review-session store ----------------------------------------------------

ACTION = {
    "trace_id": "cg_abc123",
    "contract_id": "C-001",
    "contract_title": "BrightDesk SaaS Subscription Agreement",
    "category": "Payment",
    "status": "ASSESSED",
    "risk_level": "MEDIUM",
    "action": "APPROVED",
    "comment": "Accepted with a note to renegotiate at renewal.",
    "reason": "The contract gives 15 calendar days, half the 30 calendar days in STD-PAY-01.",
    "created_at": "2026-01-01T10:00:00.000+00:00",
}


def test_records_and_lists_a_review_action():
    posted = client.post("/api/session", json=ACTION)
    assert posted.status_code == 200
    assert posted.json()["id"] == 1

    listed = client.get("/api/session").json()
    assert len(listed) == 1
    assert listed[0]["action"] == "APPROVED"
    assert listed[0]["risk_level"] == "MEDIUM"
    assert listed[0]["recorded_at"]


def test_the_trail_appends_rather_than_overwriting():
    """A reviewer may change their mind; the earlier decision is not erased."""
    client.post("/api/session", json=ACTION)
    client.post(
        "/api/session",
        json={**ACTION, "action": "REJECTED", "created_at": "2026-01-01T10:05:00.000+00:00"},
    )

    trail = client.get("/api/session", params={"trace_id": ACTION["trace_id"]}).json()
    assert [row["action"] for row in trail] == ["APPROVED", "REJECTED"]


def test_replaying_a_queued_action_is_idempotent():
    """The offline queue re-sends on reconnect. It must not duplicate rows."""
    first = client.post("/api/session", json=ACTION).json()
    second = client.post("/api/session", json=ACTION).json()

    assert first["id"] == second["id"]
    assert len(client.get("/api/session").json()) == 1


def test_history_filters_by_trace():
    client.post("/api/session", json=ACTION)
    client.post("/api/session", json={**ACTION, "trace_id": "cg_other"})

    assert len(client.get("/api/session").json()) == 2
    assert len(client.get("/api/session", params={"trace_id": "cg_other"}).json()) == 1


def test_a_malformed_action_is_rejected():
    assert client.post("/api/session", json={"action": "APPROVED"}).status_code == 422


# --- Observability -----------------------------------------------------------


def test_metrics_reports_requests_and_sessions():
    client.post("/api/session", json=ACTION)
    client.get("/health")

    body = client.get("/metrics").json()

    assert body["version"]
    assert body["uptime_s"] >= 0
    assert body["requests"]["POST /api/session"] >= 1
    assert body["sessions"]["review_actions"] == 1
    assert body["sessions"]["by_action"]["APPROVED"] == 1
    assert body["sessions"]["by_risk_level"]["MEDIUM"] == 1

    latency = body["latency_ms"]["/api/session"]
    assert latency["n"] >= 1
    assert latency["p95"] >= latency["p50"] >= 0


def test_metrics_reports_the_llm_as_off_by_default():
    body = client.get("/metrics").json()
    assert body["llm"]["enabled"] is False
    assert body["llm"]["reason"]


def test_history_survives_a_restart(tmp_path):
    """Stop the process, start it again, and the trail is still there."""
    path = str(tmp_path / "restart.db")
    Database(path).record(ACTION)

    reopened = Database(path)
    assert [row["action"] for row in reopened.history()] == ["APPROVED"]
