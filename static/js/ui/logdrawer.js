/** Structured log drawer — the trace behind whatever is on screen. */

import { clear, el } from "./dom.js";

const LEVEL_GLYPH = { debug: "·", info: "▸", warn: "!", error: "✖" };

export function renderLogDrawer(node, telemetry, { traceId = null } = {}) {
  const events = telemetry.events.filter(
    (event) => !traceId || event.trace_id === traceId || !event.trace_id,
  );

  const lines = events.slice(-120).map((event) => {
    const time = event.at.slice(11, 23);
    const detail = Object.entries(event)
      .filter(([key]) => !["at", "level", "stage", "message"].includes(key))
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");

    return el("div", [
      el("span", { class: "log-stage", text: `${time} ${LEVEL_GLYPH[event.level] || "·"} ` }),
      el("span", { class: "log-stage", text: `${event.stage.padEnd(9)} ` }),
      el("span", { text: event.message }),
      detail ? el("span", { class: "log-stage", text: `  ${detail}` }) : null,
    ]);
  });

  clear(node).append(
    el("p", { class: "section-label", text: "Trace log" }),
    el("p", {
      class: "check-detail",
      text: traceId
        ? `Filtered to ${traceId}. Every stage of the pipeline reports here.`
        : "Every stage of the pipeline reports here.",
    }),
    el(
      "div",
      { class: "log-lines inset" },
      lines.length ? lines : [el("div", { text: "No events yet." })],
    ),
  );
}
