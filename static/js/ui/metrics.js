/** Live metrics panel — counters, latency percentiles, and the NEI rate. */

import { clear, el } from "./dom.js";

function metric(label, value, title) {
  return el("div", { class: "metric flat", title }, [
    el("p", { class: "metric-value", text: String(value) }),
    el("p", { class: "metric-label", text: label }),
  ]);
}

export function renderMetrics(node, telemetry, extra = {}) {
  const snap = telemetry.snapshot();
  const { counters, latency_ms: latency } = snap;

  clear(node).append(
    el("p", { class: "section-label", text: "Metrics" }),
    el("div", { class: "metric-grid" }, [
      metric("Queries", counters.queries),
      metric("p50 total", `${latency.total.p50} ms`, "Median end-to-end engine time"),
      metric("p95 total", `${latency.total.p95} ms`),
      metric("NEI rate", `${snap.nei_rate_pct}%`, "Share of queries answered Not Enough Information"),
      metric("Review actions", counters.review_actions),
      metric("Rewrites accepted", counters.llm_rewrites, "Optional language layer"),
      metric("Rewrites rejected", counters.llm_rejections, "Guard discarded the rewrite"),
      metric("Fallback events", counters.fallback_events, "Backend unreachable, saved locally"),
    ]),
    el("p", {
      class: "section-label",
      style: "margin-top: var(--space-4)",
      text: "Per-stage latency (ms)",
    }),
    el(
      "div",
      { class: "metric-grid" },
      ["route", "retrieve", "extract", "evaluate"].map((stage) =>
        metric(stage, `${latency[stage].p50} / ${latency[stage].p95}`, "p50 / p95"),
      ),
    ),
    extra.serverNote
      ? el("p", {
          class: "check-detail",
          style: "margin-top: var(--space-4)",
          text: extra.serverNote,
        })
      : null,
  );
}
