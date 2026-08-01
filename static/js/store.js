/**
 * Review-session store.
 *
 * Writes go to the backend when it is reachable and to localStorage when it is
 * not, so a reviewer never loses an action because a server went away. The
 * chosen mode is surfaced in the UI rather than hidden.
 */

const LOCAL_KEY = "clause-guard.sessions.v1";

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocal(entries) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(entries));
  } catch {
    /* Private-mode browsers can refuse. The in-memory copy still works. */
  }
}

export class SessionStore {
  constructor({ endpoint = "api/session" } = {}) {
    this.endpoint = endpoint;
    this.mode = "checking";
    this.entries = readLocal();
    this.listeners = new Set();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener(this);
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.emit();
  }

  /** Every action recorded for one assessment, oldest first. */
  forTrace(traceId) {
    return this.entries
      .filter((e) => e.trace_id === traceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  /** Latest action per assessment, newest first — what the history list shows. */
  latestPerAssessment() {
    const byTrace = new Map();
    for (const entry of this.entries) {
      const existing = byTrace.get(entry.trace_id);
      if (!existing || entry.created_at > existing.created_at) {
        byTrace.set(entry.trace_id, entry);
      }
    }
    return [...byTrace.values()].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
  }

  async record(entry) {
    const record = {
      ...entry,
      created_at: entry.created_at || new Date().toISOString(),
      pending: true,
    };

    this.entries.push(record);
    writeLocal(this.entries);
    this.emit();

    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      record.pending = false;
      record.id = (await response.json()).id;
      this.setMode("server");
    } catch {
      // Keep it queued locally and say so in the UI.
      this.setMode("local");
    }

    writeLocal(this.entries);
    this.emit();
    return record;
  }

  /** Pull server history and merge it with anything queued locally. */
  async sync() {
    try {
      const response = await fetch(this.endpoint);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const remote = await response.json();

      const seen = new Set(remote.map(keyOf));
      const queued = this.entries.filter((e) => e.pending && !seen.has(keyOf(e)));

      this.entries = [...remote, ...queued];
      writeLocal(this.entries);
      this.setMode("server");
      this.emit();

      if (queued.length) await this.flush();
    } catch {
      this.setMode("local");
      this.emit();
    }
    return this.entries;
  }

  /** Re-send anything that was written while the backend was unreachable. */
  async flush() {
    const queued = this.entries.filter((e) => e.pending);
    for (const entry of queued) {
      try {
        const response = await fetch(this.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        entry.pending = false;
        entry.id = (await response.json()).id;
      } catch {
        this.setMode("local");
        break;
      }
    }
    writeLocal(this.entries);
    this.emit();
  }
}

function keyOf(entry) {
  return `${entry.trace_id}|${entry.created_at}|${entry.action}`;
}
