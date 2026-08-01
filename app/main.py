"""Contract Reader — FastAPI host.

The backend does three small jobs: serve the static app, persist review
actions, and (optionally, off by default) proxy a rephrasing call. It never
takes part in a risk decision — that happens in the browser, in the rule
engine.
"""

import logging
import time
from collections import Counter, deque
from contextlib import asynccontextmanager

from fastapi import FastAPI, Query, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.config import STATIC_DIR, settings
from app.db import Database
from app.rephrase import rephrase

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
log = logging.getLogger("clause_guard")

db = Database(settings.db_path)


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init_schema()
    log.info("session store: %s (%d actions)", settings.db_path, db.count())
    if settings.llm_active:
        log.info("llm: enabled (%s)", settings.llm_model)
    else:
        log.info(
            "llm: disabled (%s)", "not enabled" if not settings.llm_enabled else "no key"
        )
    yield


app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan)


# --- Request instrumentation -------------------------------------------------

STARTED_AT = time.time()
REQUEST_COUNTS: Counter = Counter()
LATENCIES: dict[str, deque] = {}


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, int(-(-p / 100 * len(ordered))) - 1))
    return round(ordered[index], 3)


@app.middleware("http")
async def record_timing(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000

    route = request.url.path
    if not route.startswith("/api") and route not in ("/health", "/metrics"):
        route = "static"

    REQUEST_COUNTS[f"{request.method} {route}"] += 1
    REQUEST_COUNTS[f"status_{response.status_code // 100}xx"] += 1
    LATENCIES.setdefault(route, deque(maxlen=1000)).append(elapsed_ms)
    return response


class ReviewAction(BaseModel):
    trace_id: str = Field(min_length=1, max_length=64)
    action: str = Field(min_length=1, max_length=32)
    contract_id: str | None = None
    contract_title: str | None = None
    category: str | None = None
    status: str | None = None
    risk_level: str | None = None
    comment: str | None = ""
    reason: str | None = ""
    created_at: str | None = None


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "version": settings.app_version}


@app.get("/metrics")
def metrics() -> dict:
    """Counters and latency percentiles for the backend's own work.

    The risk engine runs in the browser, so the numbers that matter for query
    latency are in the app's metrics panel. These cover the host: request mix,
    response times, and how much has been persisted.
    """
    actions = db.history(limit=1000)
    by_risk: Counter = Counter(row["risk_level"] or "n/a" for row in actions)
    by_action: Counter = Counter(row["action"] for row in actions)

    return {
        "version": settings.app_version,
        "uptime_s": round(time.time() - STARTED_AT, 1),
        "requests": dict(REQUEST_COUNTS),
        "latency_ms": {
            route: {
                "n": len(samples),
                "p50": percentile(list(samples), 50),
                "p95": percentile(list(samples), 95),
            }
            for route, samples in LATENCIES.items()
        },
        "sessions": {
            "review_actions": db.count(),
            "by_action": dict(by_action),
            "by_risk_level": dict(by_risk),
        },
        "llm": {
            "enabled": settings.llm_active,
            "reason": None if settings.llm_active else "disabled by configuration",
        },
    }


@app.post("/api/session")
def create_session_action(action: ReviewAction) -> dict:
    """Persist one human-review action. Replays are idempotent."""
    return db.record(action.model_dump())


@app.get("/api/session")
def list_session_actions(
    trace_id: str | None = None,
    limit: int = Query(default=200, ge=1, le=1000),
) -> list[dict]:
    return db.history(limit=limit, trace_id=trace_id)


class RephraseRequest(BaseModel):
    """Only the computed narrative travels. The contract never does."""

    reason: str = Field(default="", max_length=4000)
    checks: list[dict] = Field(default_factory=list, max_length=20)
    standard_id: str | None = Field(default=None, max_length=32)


@app.options("/api/rephrase")
def rephrase_status() -> dict:
    """Whether the language layer is usable, and why not when it is not."""
    if settings.llm_active:
        return {"enabled": True, "model": settings.llm_model, "reason": None}

    reason = (
        "switched off in configuration"
        if not settings.llm_enabled
        else "no API key configured"
    )
    return {"enabled": False, "model": None, "reason": reason}


@app.post("/api/rephrase")
async def rephrase_reason(request: RephraseRequest) -> dict:
    """Rewrite a computed reason. Falls back to the original on any problem."""
    result = await rephrase(request.model_dump())
    if not result["rewritten"]:
        REQUEST_COUNTS["llm_rejections"] += 1
    else:
        REQUEST_COUNTS["llm_rewrites"] += 1
    return result


@app.delete("/api/session/{trace_id}")
def delete_session_action(trace_id: str) -> dict:
    """Remove every review action recorded for one assessment."""
    return {"deleted": db.delete(trace_id), "trace_id": trace_id}


@app.delete("/api/session")
def clear_session_actions() -> dict:
    """Clear the review history."""
    return {"deleted": db.clear()}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
