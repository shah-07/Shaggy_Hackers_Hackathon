/**
 * Client-side telemetry: structured events, counters, and latency percentiles.
 *
 * Every assessment already carries a trace ID and a per-stage timing
 * breakdown. This collects them so the metrics panel and the log drawer can
 * show what the engine actually did, rather than what it claims.
 */

const MAX_EVENTS = 400;
const STAGES = ["route", "retrieve", "extract", "evaluate", "total"];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index];
}

export class Telemetry {
  constructor() {
    this.events = [];
    this.counters = {
      queries: 0,
      assessed: 0,
      not_enough_information: 0,
      category_not_supported: 0,
      needs_clarification: 0,
      review_actions: 0,
      llm_rewrites: 0,
      llm_rejections: 0,
      fallback_events: 0,
    };
    this.samples = Object.fromEntries(STAGES.map((s) => [s, []]));
    this.listeners = new Set();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener(this);
  }

  log(level, stage, message, detail = {}) {
    this.events.push({
      at: new Date().toISOString(),
      level,
      stage,
      message,
      ...detail,
    });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.emit();
  }

  count(name, by = 1) {
    if (!(name in this.counters)) this.counters[name] = 0;
    this.counters[name] += by;
    this.emit();
  }

  /** Record one completed assessment. */
  observe(result) {
    this.counters.queries += 1;

    const bucket = {
      ASSESSED: "assessed",
      NOT_ENOUGH_INFORMATION: "not_enough_information",
      CATEGORY_NOT_SUPPORTED: "category_not_supported",
      NEEDS_CLARIFICATION: "needs_clarification",
    }[result.status];
    if (bucket) this.counters[bucket] += 1;

    for (const stage of STAGES) {
      const value = result.timings_ms[stage];
      if (typeof value === "number") this.samples[stage].push(value);
    }

    this.log("info", "pipeline", `${result.status} · ${result.risk_level || "—"}`, {
      trace_id: result.trace_id,
      contract_id: result.contract_id,
      category: result.category,
      total_ms: result.timings_ms.total,
      retrieval_score: result.evidence?.retrieval_score ?? null,
      sub_aspect: result.sub_aspect?.check_id ?? null,
    });

    for (const line of result.routing?.trace || []) {
      this.log("debug", "router", line, { trace_id: result.trace_id });
    }

    return result;
  }

  latency(stage = "total") {
    const sorted = [...(this.samples[stage] || [])].sort((a, b) => a - b);
    return {
      n: sorted.length,
      p50: Number(percentile(sorted, 50).toFixed(3)),
      p95: Number(percentile(sorted, 95).toFixed(3)),
      max: Number((sorted[sorted.length - 1] || 0).toFixed(3)),
    };
  }

  neiRate() {
    const { queries, not_enough_information: nei } = this.counters;
    return queries ? Number(((nei / queries) * 100).toFixed(1)) : 0;
  }

  snapshot() {
    return {
      counters: { ...this.counters },
      nei_rate_pct: this.neiRate(),
      latency_ms: Object.fromEntries(STAGES.map((s) => [s, this.latency(s)])),
    };
  }
}
