/**
 * Human review.
 *
 * R5: every result shows "Human Review: Required" until a reviewer acts. The
 * buttons stay enabled afterwards so a reviewer can change their mind, and each
 * action appends to the audit trail rather than overwriting the last one.
 */

import { el, formatTime } from "./dom.js";

const ACTIONS = [
  { action: "APPROVED", label: "Approve" },
  { action: "REJECTED", label: "Reject" },
  { action: "MARKED", label: "Mark for review" },
];

function stateLine(entries) {
  if (!entries.length) {
    return el("span", { text: "Human review: REQUIRED · not yet reviewed" });
  }
  const latest = entries[entries.length - 1];
  return el("span", {
    text: `Human review: ${latest.action} · ${formatTime(latest.created_at)}`,
  });
}

export function renderReview(
  result,
  { entries = [], onAction, storageMode, comment = "", onCommentInput = () => {} },
) {
  const trail = el(
    "ul",
    { class: "audit-trail" },
    entries.map((entry) =>
      el("li", [
        el("time", { datetime: entry.created_at, text: formatTime(entry.created_at) }),
        el("span", {
          text:
            `${entry.action}${entry.comment ? ` — ${entry.comment}` : ""}` +
            (entry.pending ? " · queued locally" : ""),
        }),
      ]),
    ),
  );

  const commentBox = el("input", {
    type: "text",
    id: "review-comment",
    class: "control",
    placeholder: "Comment (optional)",
    value: comment,
    style: "flex: 1 1 220px; cursor: text; text-align: left",
    onInput: (event) => onCommentInput(event.target.value),
  });

  const buttons = ACTIONS.map(({ action, label }) =>
    el("button", {
      type: "button",
      class: "control",
      text: label,
      onClick: () => {
        onAction(action, commentBox.value.trim());
        onCommentInput("");
      },
    }),
  );

  return el("section", { class: "panel raised", "aria-label": "Human review" }, [
    el("p", { class: "section-label", text: "Human review" }),
    el("div", { class: "review-state" }, [
      stateLine(entries),
      el("span", {
        class: "storage-pill inset",
        dataset: { mode: storageMode },
        text: storageMode === "local" ? "offline — saved locally" : "saved to server",
      }),
    ]),
    el("div", { class: "review-actions" }, [...buttons, commentBox]),
    entries.length ? trail : null,
  ]);
}

export function renderHistory(items, { onSelect }) {
  if (!items.length) {
    return [el("li", { class: "history-empty", text: "No reviews yet." })];
  }

  const glyph = { LOW: "✓", MEDIUM: "▲", HIGH: "✖", NOT_ENOUGH_INFORMATION: "?" };

  return items.map((item) =>
    el("li", [
      el("button", { type: "button", class: "control", onClick: () => onSelect(item) }, [
        el("span", { text: item.contract_id }),
        el("span", { class: "check-detail", text: item.category }),
        el("span", { class: `history-meta risk-${item.risk_level || "NONE"}` }, [
          el("span", { "aria-hidden": "true", text: glyph[item.risk_level] || "–" }),
          el("span", { text: (item.risk_level || "n/a").slice(0, 4) }),
        ]),
      ]),
    ]),
  );
}
