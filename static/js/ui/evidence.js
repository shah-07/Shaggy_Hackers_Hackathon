/**
 * The evidence pair.
 *
 * Two inset slabs side by side: what the contract says, and what the approved
 * standard says. Both in the serif face, both verbatim, with the phrases the
 * extractor actually keyed on underlined. The comparison is the product, so it
 * gets the visual weight.
 */

import { el, markSpans } from "./dom.js";

function slab({ label, heading, text, spans, score, role = "clause", wide = false }) {
  return el("article", {
    class: `slab inset${wide ? " slab-wide" : ""}`,
    dataset: { role },
  }, [
    el("header", { class: "slab-head" }, [
      el("span", { text: label }),
      heading ? el("span", { text: `· ${heading}` }) : null,
      score !== undefined && score !== null
        ? el("span", {
            class: "score",
            text: `score ${score.toFixed(2)}`,
            title: "BM25 with synonym expansion and a category prior",
          })
        : null,
    ]),
    el("p", { class: "quoted" }, [markSpans(text, spans)]),
  ]);
}

export function renderEvidence(result) {
  const sources = result.evidence?.sources || [];
  const standard = result.standard;

  const section = el("section", { class: "panel raised", "aria-label": "Evidence" }, [
    el("p", { class: "section-label", text: "Evidence" }),
  ]);

  if (!sources.length && !standard) return section;

  // One clause: a true side-by-side. Several (C-003): stack the clauses first,
  // then the standard, so each check can still cite its own heading.
  const grid = el("div", { class: "evidence-grid" });

  for (const source of sources) {
    grid.append(
      slab({
        label: "Contract clause",
        heading: source.clause_heading,
        text: source.clause_text,
        spans: source.highlight_spans,
        score: source.retrieval_score,
      }),
    );
  }

  if (standard) {
    grid.append(
      slab({
        label: "Company standard",
        heading: standard.id,
        text: standard.text,
        spans: standard.highlight_spans || [],
        role: "standard",
        // With one clause the pair sits side by side. With several (C-003) the
        // standard becomes the full-width reference they are all measured on.
        wide: sources.length > 1,
      }),
    );
  }

  section.append(grid);

  if (result.retrieval) {
    section.append(renderWhyThisClause(result));
  }

  return section;
}

/** "Why this clause?" — the retrieval ranking, shown rather than asserted. */
function renderWhyThisClause(result) {
  const { method, params, ranked, signals } = result.retrieval;

  const rows = ranked.map((row) =>
    el("li", {
      text:
        `${row.rank}. ${row.heading} (${row.category}) — ${row.score.toFixed(2)}` +
        (row.category_boosted ? ` · category prior ×${params.category_boost}` : ""),
    }),
  );

  return el("details", { class: "why-panel", style: "margin-top: var(--space-4)" }, [
    el("summary", { text: "Why this clause?" }),
    el("p", {
      class: "check-detail",
      text: `${method} · k1=${params.k1}, b=${params.b}, synonym weight ${params.synonym_weight}. Absence needs both the declared-clause signal and the score floor of ${signals.floor} to agree.`,
    }),
    el("ol", { class: "coverage-notes", style: "list-style: none" }, rows),
  ]);
}
