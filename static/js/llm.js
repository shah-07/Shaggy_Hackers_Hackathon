/**
 * Optional language layer. Off by default.
 *
 * It is permitted exactly one job: rewriting an already-computed reason string
 * into smoother prose. It never decides a risk level, extracts a fact,
 * classifies a clause, answers a question, or summarises a contract. Nothing
 * here can reach the rule engine — the engine has already finished by the time
 * this module sees anything.
 *
 * The output is then checked token by token. Any number that was not in the
 * input, any length blow-up, or any advisory word discards the rewrite and
 * restores the deterministic text.
 */

import { numericTokens } from "./engine/text.js";

const ADVISORY = /\b(recommend|recommends|recommended|should|advise|advises|advice|legal|lawful|compliant)\b/i;
const MAX_LENGTH_RATIO = 2.5;

// STD-PAY-01 and PAY.C1 are names, not quantities. They are compared as
// identifiers in their own right so a changed ID is caught explicitly rather
// than showing up as a stray digit.
const IDENTIFIER = /\bSTD-[A-Z]+-\d+\b|\b[A-Z]+\.C\d+[a-z]?\b/g;

function identifiers(text) {
  return new Set(String(text ?? "").match(IDENTIFIER) || []);
}

function quantities(text) {
  return numericTokens(String(text ?? "").replace(IDENTIFIER, " "));
}

/**
 * Validate a candidate rewrite against the text it was supposed to rephrase.
 *
 * @returns {{ok: boolean, reason?: string}}
 */
export function validateRewrite(original, candidate) {
  if (typeof candidate !== "string" || !candidate.trim()) {
    return { ok: false, reason: "empty response" };
  }

  const before = new Set(quantities(original));
  const after = quantities(candidate);
  const invented = after.filter((n) => !before.has(n));
  if (invented.length) {
    return { ok: false, reason: `invented number(s): ${invented.join(", ")}` };
  }

  const missing = [...before].filter((n) => !after.includes(n));
  if (missing.length) {
    return { ok: false, reason: `dropped number(s): ${missing.join(", ")}` };
  }

  const idsBefore = identifiers(original);
  const idsAfter = identifiers(candidate);
  for (const id of idsBefore) {
    if (!idsAfter.has(id)) return { ok: false, reason: `dropped identifier: ${id}` };
  }
  for (const id of idsAfter) {
    if (!idsBefore.has(id)) return { ok: false, reason: `invented identifier: ${id}` };
  }

  if (candidate.length > original.length * MAX_LENGTH_RATIO) {
    return { ok: false, reason: "output too long" };
  }

  const advisory = candidate.match(ADVISORY);
  if (advisory) {
    return { ok: false, reason: `advisory language: "${advisory[0]}"` };
  }

  return { ok: true };
}

/** The only payload allowed to leave the browser. Never the contract. */
export function buildPayload(result) {
  return {
    reason: result.reason,
    checks: (result.checks || [])
      .filter((c) => c.outcome === "MEDIUM" || c.outcome === "HIGH")
      .map((c) => ({
        label: c.label,
        expected: c.expected,
        found: c.found,
      })),
    standard_id: result.standard ? result.standard.id : null,
  };
}

export class RephraseClient {
  constructor({ endpoint = "api/rephrase", telemetry = null } = {}) {
    this.endpoint = endpoint;
    this.telemetry = telemetry;
    this.available = false;
    this.reason = "not checked";
    this.cache = new Map();
  }

  cacheKey(result) {
    return `${result.contract_id}|${result.category}|${result.risk_level}`;
  }

  /** Ask the backend whether the layer is configured at all. */
  async probe() {
    try {
      const response = await fetch(this.endpoint, { method: "OPTIONS" });
      const body = await response.json();
      this.available = Boolean(body.enabled);
      this.reason = body.reason || "";
    } catch {
      this.available = false;
      this.reason = "backend unreachable";
    }
    return this.available;
  }

  /**
   * Rewrite `result.reason`, or return null so the caller keeps the
   * deterministic text. Never throws.
   */
  async rephrase(result) {
    if (!this.available || !result.reason) return null;

    const key = this.cacheKey(result);
    if (this.cache.has(key)) {
      this.telemetry?.count("llm_cache_hits");
      return this.cache.get(key);
    }

    let candidate = null;
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(result)),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      candidate = (await response.json()).text;
    } catch (error) {
      this.telemetry?.count("llm_rejections");
      this.telemetry?.log("warn", "llm", `rewrite discarded — ${error.message}`, {
        trace_id: result.trace_id,
      });
      return null;
    }

    const verdict = validateRewrite(result.reason, candidate);
    if (!verdict.ok) {
      this.telemetry?.count("llm_rejections");
      this.telemetry?.log("warn", "llm", `rewrite discarded — ${verdict.reason}`, {
        trace_id: result.trace_id,
      });
      return null;
    }

    this.telemetry?.count("llm_rewrites");
    this.telemetry?.log("info", "llm", "rewrite accepted", {
      trace_id: result.trace_id,
    });
    this.cache.set(key, candidate);
    return candidate;
  }
}
