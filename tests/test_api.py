"""Backend surface: health, static hosting, and the review-session store."""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["version"]


def test_serves_the_app_shell():
    r = client.get("/")
    assert r.status_code == 200
    assert "Clause Guard" in r.text


def test_serves_the_corpus():
    r = client.get("/data/contracts.json")
    assert r.status_code == 200
    assert "C-001" in r.json()
