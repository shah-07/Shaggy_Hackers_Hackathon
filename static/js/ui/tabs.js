/** Result tabs. Presentation only — every panel is built from the same result. */

import { el } from "./dom.js";

export const TABS = [
  { id: "verdict", label: "Verdict" },
  { id: "evidence", label: "Evidence" },
  { id: "checks", label: "Findings" },
  { id: "review", label: "Review" },
];

export function renderTabs(active, counts, onSelect) {
  return el(
    "div",
    { class: "tabs inset", role: "tablist" },
    TABS.map((tab) =>
      el("button", {
        type: "button",
        class: "control tab",
        role: "tab",
        "aria-selected": String(tab.id === active),
        onClick: () => onSelect(tab.id),
      }, [
        tab.label,
        counts[tab.id]
          ? el("span", { class: "tab-count", text: String(counts[tab.id]) })
          : null,
      ]),
    ),
  );
}
