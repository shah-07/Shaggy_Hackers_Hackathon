"""Clause Guard — FastAPI host.

The backend does three small jobs: serve the static app, persist review
actions, and (optionally, off by default) proxy a rephrasing call. It never
takes part in a risk decision — that happens in the browser, in the rule
engine.
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.config import STATIC_DIR, settings
from app.db import Database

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


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
