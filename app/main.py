"""Clause Guard — FastAPI host.

The backend does three small jobs: serve the static app, persist review
actions, and (optionally, off by default) proxy a rephrasing call. It never
takes part in a risk decision — that happens in the browser, in the rule
engine.
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import STATIC_DIR, settings

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
log = logging.getLogger("clause_guard")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.llm_active:
        log.info("llm: enabled (%s)", settings.llm_model)
    else:
        log.info("llm: disabled (%s)", "not enabled" if not settings.llm_enabled else "no key")
    yield


app = FastAPI(
    title=settings.app_name, version=settings.app_version, lifespan=lifespan
)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "version": settings.app_version}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
