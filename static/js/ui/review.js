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

export function renderHistory(items, { onSelect, onDelete }) {
  if (!items.length) {
    return [el("li", { class: "history-empty", text: "No reviews yet." })];
  }

  const glyph = { LOW: "✓", MEDIUM: "▲", HIGH: "✖", NOT_ENOUGH_INFORMATION: "?" };

  return items.map((item) =>
    el("li", { class: "history-row" }, [
      el("button", { type: "button", class: "control", onClick: () => onSelect(item) }, [
        el("span", { text: item.contract_id }),
        el("span", { class: "check-detail", text: item.category }),
        el("span", { class: `history-meta risk-${item.risk_level || "NONE"}` }, [
          el("span", { "aria-hidden": "true", text: glyph[item.risk_level] || "–" }),
          el("span", { text: (item.risk_level || "n/a").slice(0, 4) }),
        ]),
      ]),
      el("button", {
        type: "button",
        class: "control history-delete",
        title: `Remove the review of ${item.contract_id} · ${item.category}`,
        "aria-label": `Remove the review of ${item.contract_id} ${item.category}`,
        text: "×",
        onClick: () => onDelete(item),
      }),
    ]),
  );
}

/**
 * When the question did not name a category, every supported one is reviewed
 * and the results are offered as a list rather than picked between silently.
 */
export function renderSummary(results, { onSelect, reviewStateFor = () => null }) {
  const glyph = { LOW: "✓", MEDIUM: "▲", HIGH: "✖", NOT_ENOUGH_INFORMATION: "?" };
  const contract = results[0];

  const rows = results.map((result) => {
    const level = result.risk_level || "NOT_ENOUGH_INFORMATION";
    const reviewed = reviewStateFor(result.trace_id);
    return el("li", [
      el(
        "button",
        {
          type: "button",
          class: "control summary-row",
          onClick: () => onSelect(result.category),
        },
        [
          el("span", {
            class: `check-outcome risk-${level}`,
            "aria-hidden": "true",
            text: glyph[level] || "–",
          }),
          el("span", { class: "summary-category", text: result.category }),
          el("span", {
            class: `check-outcome risk-${level}`,
            text: level.replace(/_/g, " "),
          }),
          el("span", {
            class: "check-detail summary-reason",
            text:
              result.status === "ASSESSED"
                ? result.reason
                : result.message || "",
          }),
          // R5: a risk level is never shown without its review state.
          el("span", {
            class: "summary-review",
            text: reviewed ? `Reviewed · ${reviewed}` : "Human review: REQUIRED",
          }),
        ],
      ),
    ]);
  });

  return el("section", { class: "panel raised", "aria-label": "Clause review" }, [
    el("p", { class: "section-label", text: "Clause review" }),
    el("div", { class: "verdict-head" }, [
      el("span", { class: "contract-id", text: contract.contract_id }),
      el("h2", { text: contract.contract_title || "" }),
    ]),
    el("p", {
      class: "notice",
      text: "No category was named in the question, so every supported category was reviewed. Open one for its evidence and checks. Human review is required on each of them.",
    }),
    el("ul", { class: "check-list summary-list" }, rows),
    contract.dataset_note
      ? el("p", { class: "check-detail", text: `Dataset note: ${contract.dataset_note}` })
      : null,
  ]);
}
