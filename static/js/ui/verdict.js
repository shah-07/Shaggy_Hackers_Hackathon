/**
 * The verdict card and the check list.
 *
 * Risk is never communicated by colour alone: every level carries a colour, an
 * uppercase word, and a distinct glyph. The risk level is never rendered
 * without its evidence — the caller assembles both or neither.
 */

import { el } from "./dom.js";

const RISK_GLYPH = {
  LOW: "✓",
  MEDIUM: "▲",
  HIGH: "✖",
  NOT_ENOUGH_INFORMATION: "?",
};

const RISK_WORD = {
  LOW: "Low risk",
  MEDIUM: "Medium risk",
  HIGH: "High risk",
  NOT_ENOUGH_INFORMATION: "Not enough information",
};

const OUTCOME_GLYPH = {
  PASS: "✓",
  MEDIUM: "▲",
  HIGH: "✖",
  NOT_ADDRESSED: "○",
  NOT_APPLICABLE: "–",
};

export function riskBadge(level) {
  const key = level || "NOT_ENOUGH_INFORMATION";
  return el("p", { class: `risk-badge inset risk-${key}` }, [
    el("span", { class: "glyph", "aria-hidden": "true", text: RISK_GLYPH[key] || "?" }),
    el("span", { text: (RISK_WORD[key] || key).toUpperCase() }),
  ]);
}

function head(result) {
  return el("header", { class: "verdict-head" }, [
    el("span", { class: "contract-id", text: result.contract_id || "—" }),
    el("h2", { text: result.category || "No category" }),
    el("span", {
      class: "trace",
      text: `${result.trace_id} · ${result.timings_ms.total} ms`,
      title: "Trace ID and end-to-end engine time",
    }),
  ]);
}

function subAspectLead(sub) {
  if (!sub) return null;

  const answered = sub.status === "ASSESSED";
  return el("div", { class: "sub-aspect inset" }, [
    el("p", {
      class: "sub-question",
      text: `You asked about: ${sub.matched_phrase || sub.label}`,
    }),
    el("p", { class: `sub-answer outcome-${answered ? sub.outcome : "NOT_ADDRESSED"}` }, [
      el("span", {
        "aria-hidden": "true",
        text: `${OUTCOME_GLYPH[answered ? sub.outcome : "NOT_ADDRESSED"]} `,
      }),
      `${sub.check_id}${sub.label ? ` · ${sub.label}` : ""} — ${
        answered ? sub.outcome : "NOT ENOUGH INFORMATION"
      }`,
    ]),
    el("p", { class: "check-detail", text: answered ? sub.explanation : sub.message }),
  ]);
}

export function renderVerdict(result, { rewritten = null } = {}) {
  const card = el("section", { class: "panel raised", "aria-label": "Verdict" }, [
    head(result),
    riskBadge(result.risk_level),
  ]);

  const reason = rewritten || result.reason;
  if (reason) card.append(el("p", { class: "reason", text: reason }));

  if (rewritten) {
    card.append(
      el("span", {
        class: "rewrite-badge inset",
        text: "Plain-language rewrite · risk level computed by rules",
      }),
    );
  }

  const lead = subAspectLead(result.sub_aspect);
  if (lead) card.append(lead);

  return card;
}

export function renderChecks(result) {
  if (!result.checks.length) return null;

  const leadId = result.sub_aspect ? result.sub_aspect.check_id : null;
  const ordered = [...result.checks].sort((a, b) => {
    if (a.id === leadId) return -1;
    if (b.id === leadId) return 1;
    return 0;
  });

  const list = el(
    "ul",
    { class: "check-list" },
    ordered.map((row) =>
      el("li", { class: `check-row flat${row.id === leadId ? " is-lead" : ""}` }, [
        el("span", {
          class: `check-outcome outcome-${row.outcome}`,
          "aria-hidden": "true",
          text: OUTCOME_GLYPH[row.outcome] || "·",
        }),
        el("span", { class: "check-id", text: row.id }),
        el("span", { class: "check-title", text: row.label }),
        el("span", {
          class: `check-outcome outcome-${row.outcome}`,
          text: row.outcome.replace(/_/g, " "),
        }),
        el("span", {
          class: "check-detail",
          text: `expected ${row.expected} · found ${row.found}`,
        }),
      ]),
    ),
  );

  const section = el("section", { class: "panel raised", "aria-label": "Checks" }, [
    el("p", { class: "section-label", text: "Checks" }),
    list,
  ]);

  if (result.coverage_notes.length) {
    section.append(
      el("p", {
        class: "section-label",
        style: "margin-top: var(--space-4)",
        text: "Coverage notes",
      }),
      el(
        "ul",
        { class: "coverage-notes" },
        result.coverage_notes.map((note) =>
          el("li", { text: `${note.check_id} — ${note.text}` }),
        ),
      ),
    );
  }

  return section;
}

/**
 * NOT_ENOUGH_INFORMATION gets its own panel: the message, the contract's own
 * dataset note, and the standard for reference. No checks, no comparison, no
 * numbers.
 */
export function renderNotEnoughInformation(result) {
  return el("section", { class: "panel raised", "aria-label": "Not enough information" }, [
    head(result),
    riskBadge("NOT_ENOUGH_INFORMATION"),
    el("div", { class: "notice", style: "margin-top: var(--space-4)" }, [
      el("p", { text: result.message }),
      result.dataset_note
        ? el("p", { class: "check-detail", text: `Dataset note: ${result.dataset_note}` })
        : null,
    ]),
  ]);
}

/** Out-of-scope categories: reference only, never a fabricated risk level. */
export function renderNotSupported(result) {
  return el("section", { class: "panel raised", "aria-label": "Category not supported" }, [
    head(result),
    el("div", { class: "notice" }, [
      el("strong", { text: "No risk assessment is produced for this category." }),
      el("p", { text: result.message }),
    ]),
  ]);
}

/** The router could not separate two candidates, so it asks. */
export function renderClarification(result, { onPickCategory }) {
  const candidates = result.routing?.category_candidates || [];

  return el("section", { class: "panel raised", "aria-label": "Clarification needed" }, [
    el("p", { class: "section-label", text: "Clarification needed" }),
    el("div", { class: "notice" }, [el("p", { text: result.message })]),
    candidates.length
      ? el(
          "div",
          { class: "candidate-row" },
          candidates.map((candidate) =>
            el("button", {
              type: "button",
              class: "control",
              text: `${candidate.category} (${candidate.score})`,
              onClick: () => onPickCategory(candidate.category),
            }),
          ),
        )
      : null,
  ]);
}
