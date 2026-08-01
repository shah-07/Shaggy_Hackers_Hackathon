"""SQLite review-session store.

Append-only by design: a reviewer changing their mind adds a row, it never
overwrites one. The audit trail is the record of what was decided and when.
"""

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS review_actions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    trace_id      TEXT    NOT NULL,
    contract_id   TEXT,
    contract_title TEXT,
    category      TEXT,
    status        TEXT,
    risk_level    TEXT,
    action        TEXT    NOT NULL,
    comment       TEXT,
    reason        TEXT,
    created_at    TEXT    NOT NULL,
    recorded_at   TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_review_trace ON review_actions (trace_id);
CREATE INDEX IF NOT EXISTS idx_review_created ON review_actions (created_at);

-- One row per (trace, action, client timestamp). A queued action replayed
-- after the backend comes back lands on the same key and is ignored.
CREATE UNIQUE INDEX IF NOT EXISTS idx_review_identity
    ON review_actions (trace_id, action, created_at);
"""

COLUMNS = (
    "id",
    "trace_id",
    "contract_id",
    "contract_title",
    "category",
    "status",
    "risk_level",
    "action",
    "comment",
    "reason",
    "created_at",
    "recorded_at",
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class Database:
    def __init__(self, path: str):
        self.path = path
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._memory_conn = sqlite3.connect(path) if path == ":memory:" else None
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = self._memory_conn or sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            if self._memory_conn is None:
                conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA)

    def record(self, entry: dict) -> dict:
        """Insert one review action. Replaying a queued action is a no-op."""
        row = {
            "trace_id": entry["trace_id"],
            "contract_id": entry.get("contract_id"),
            "contract_title": entry.get("contract_title"),
            "category": entry.get("category"),
            "status": entry.get("status"),
            "risk_level": entry.get("risk_level"),
            "action": entry["action"],
            "comment": entry.get("comment") or "",
            "reason": entry.get("reason") or "",
            "created_at": entry.get("created_at") or now_iso(),
            "recorded_at": now_iso(),
        }

        with self.connect() as conn:
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO review_actions
                    (trace_id, contract_id, contract_title, category, status,
                     risk_level, action, comment, reason, created_at, recorded_at)
                VALUES
                    (:trace_id, :contract_id, :contract_title, :category, :status,
                     :risk_level, :action, :comment, :reason, :created_at, :recorded_at)
                """,
                row,
            )
            if cursor.rowcount:
                row["id"] = cursor.lastrowid
            else:
                existing = conn.execute(
                    """
                    SELECT id FROM review_actions
                    WHERE trace_id = ? AND action = ? AND created_at = ?
                    """,
                    (row["trace_id"], row["action"], row["created_at"]),
                ).fetchone()
                row["id"] = existing["id"] if existing else None

        return row

    def history(self, limit: int = 200, trace_id: str | None = None) -> list[dict]:
        query = f"SELECT {', '.join(COLUMNS)} FROM review_actions"
        params: list = []
        if trace_id:
            query += " WHERE trace_id = ?"
            params.append(trace_id)
        query += " ORDER BY created_at ASC, id ASC LIMIT ?"
        params.append(limit)

        with self.connect() as conn:
            return [dict(row) for row in conn.execute(query, params)]

    def delete(self, trace_id: str) -> int:
        """Remove every action for one assessment. Returns rows removed."""
        with self.connect() as conn:
            cursor = conn.execute(
                "DELETE FROM review_actions WHERE trace_id = ?", (trace_id,)
            )
            return cursor.rowcount

    def clear(self) -> int:
        with self.connect() as conn:
            return conn.execute("DELETE FROM review_actions").rowcount

    def count(self) -> int:
        with self.connect() as conn:
            return conn.execute("SELECT COUNT(*) AS n FROM review_actions").fetchone()["n"]
