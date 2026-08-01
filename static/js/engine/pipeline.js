/**
 * Orchestration: route → retrieve → extract → evaluate, with a trace ID and a
 * per-stage timing breakdown attached to every result.
 *
 * One result shape comes out of here regardless of outcome, so the UI never has
 * to guess which fields exist.
 */

import { extract, highlightSpansByHeading } from "./extractor.js";
import { retrieve } from "./retriever.js";
import { route } from "./router.js";
import { aggregate, assembleReason, coverageNotes, evaluate } from "./rules.js";

const HEX = "0123456789abcdef";

function now() {
  return typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
}

export function newTraceId(random = Math.random) {
  let id = "cg_";
  for (let i = 0; i < 6; i += 1) id += HEX[Math.floor(random() * 16)];
  return id;
}

function ms(value) {
  return Number(value.toFixed(3));
}

function fillTemplate(template, values) {
  return String(template || "").replace(/\{(\w+)\}/g, (_, key) =>
    values[key] === undefined ? `{${key}}` : String(values[key]),
  );
}

function emptyResult(traceId, contract, category) {
  return {
    trace_id: traceId,
    contract_id: contract ? contract.id : null,
    contract_title: contract ? contract.title : null,
    dataset_note: contract ? contract.dataset_note : null,
    category: category || null,
    status: "ASSESSED",
    risk_level: null,
    message: null,
    evidence: null,
    standard: null,
    facts: {},
    checks: [],
    coverage_notes: [],
    sub_aspect: null,
    reason: "",
    human_review: "REQUIRED",
    routing: null,
    retrieval: null,
    timings_ms: {},
  };
}

function standardBlock(standards, standardId) {
  const standard = standards[standardId];
  if (!standard) return null;
  return {
    id: standard.id,
    text: standard.text,
    category: standard.category,
    in_scope: standard.in_scope,
    highlight_spans: [],
  };
}

/**
 * Locate, inside the standard, the requirement each driving check measured
 * against. The quotes live in rules.json and are verbatim substrings of the
 * standard, so this only ever highlights text the standard actually contains.
 */
function standardSpans(standard, checks, categoryRules, focusIds) {
  if (!standard) return [];
  const byId = new Map((categoryRules.checks || []).map((c) => [c.id, c]));
  const spans = [];

  for (const row of checks) {
    const wanted = focusIds.has(row.id);
    if (!wanted) continue;
    const quote = byId.get(row.id)?.standard_quote;
    if (!quote) continue;
    const at = standard.text.indexOf(quote);
    if (at >= 0) spans.push([at, at + quote.length]);
  }

  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return merged;
}

function evidenceBlock(matches, meta) {
  if (!matches.length) return null;
  const spansByHeading = highlightSpansByHeading(meta || {});
  const ordered = [...matches].sort((a, b) => b.score - a.score);
  const primary = ordered[0];

  const sources = ordered.map((row) => ({
    clause_heading: row.clause.heading,
    clause_text: row.clause.text,
    highlight_spans: spansByHeading.get(row.clause.heading) || [],
    retrieval_score: row.score,
    rank: row.rank,
  }));

  return {
    clause_heading: primary.clause.heading,
    clause_text: primary.clause.text,
    highlight_spans: spansByHeading.get(primary.clause.heading) || [],
    retrieval_score: primary.score,
    retrieval_method: "bm25+synonym",
    sources,
  };
}

function subAspectBlock(checkId, phrase, checks, category, messages) {
  if (!checkId) return null;
  const row = checks.find((c) => c.id === checkId);
  if (!row) {
    return {
      check_id: checkId,
      matched_phrase: phrase,
      status: "NOT_ENOUGH_INFORMATION",
      outcome: null,
      label: null,
      message: fillTemplate(messages.sub_aspect_nei, {
        category,
        aspect: "that point",
      }),
    };
  }

  const unanswered = row.outcome === "NOT_ADDRESSED" || row.outcome === "NOT_APPLICABLE";
  return {
    check_id: row.id,
    matched_phrase: phrase,
    label: row.label,
    status: unanswered ? "NOT_ENOUGH_INFORMATION" : "ASSESSED",
    outcome: unanswered ? null : row.outcome,
    expected: row.expected,
    found: row.found,
    explanation: row.explanation,
    source_heading: row.source_heading,
    message: unanswered
      ? fillTemplate(messages.sub_aspect_nei, {
          category,
          aspect: row.label.toLowerCase(),
        })
      : null,
  };
}

/**
 * Run the full pipeline.
 *
 * @param {{query?: string, contract_id?: string|null, category?: string|null}} input
 * @param {{contracts: object, standards: object, rules: object, synonyms: object}} data
 */
export function assess(input, data, options = {}) {
  const traceId = options.trace_id || newTraceId(options.random);
  const { contracts, standards, rules, synonyms } = data;
  const messages = rules.messages || {};
  const timings = {};

  const t0 = now();
  const routing = route(input, data);
  timings.route = ms(now() - t0);

  const contract = routing.contract_id ? contracts[routing.contract_id] : null;
  const result = emptyResult(traceId, contract, routing.category);
  result.routing = routing;

  if (!contract || !routing.category) {
    result.status = "NEEDS_CLARIFICATION";
    result.message = !contract
      ? "Which contract should be reviewed? Select one and ask again."
      : "Which clause category should be reviewed? Pick one of the suggestions.";
    result.timings_ms = { ...timings, total: ms(now() - t0) };
    return result;
  }

  const categoryRules = (rules.categories || {})[routing.category];
  if (!categoryRules) {
    result.status = "CATEGORY_NOT_SUPPORTED";
    result.message = messages.category_not_supported;
    result.timings_ms = { ...timings, total: ms(now() - t0) };
    return result;
  }

  result.standard = standardBlock(standards, categoryRules.standard_id);

  const t1 = now();
  const retrieval = retrieve(
    { contract, category: routing.category, query: input.query || "" },
    data,
  );
  timings.retrieve = ms(now() - t1);
  result.retrieval = {
    method: retrieval.method,
    params: retrieval.params,
    signals: retrieval.signals,
    ranked: retrieval.ranked.map((row) => ({
      heading: row.clause.heading,
      category: row.clause.category,
      score: row.score,
      base_score: row.base_score,
      category_boosted: row.category_boosted,
      rank: row.rank,
    })),
  };

  // Out-of-scope categories are shown for reference and never scored.
  if (!categoryRules.in_scope) {
    result.status = "CATEGORY_NOT_SUPPORTED";
    result.message = messages.category_not_supported;
    result.evidence = evidenceBlock(retrieval.matches, {});
    result.reason = "";
    result.timings_ms = { ...timings, total: ms(now() - t0) };
    return result;
  }

  if (!retrieval.present) {
    result.status = "NOT_ENOUGH_INFORMATION";
    result.risk_level = "NOT_ENOUGH_INFORMATION";
    result.message = fillTemplate(messages.not_enough_information, {
      category: routing.category,
    });
    result.reason = result.message;
    if (retrieval.signals.conflict) {
      result.signal_conflict = true;
      result.message +=
        " Retrieval found related wording filed under a different clause heading, so the two absence signals disagree. This has been flagged for the reviewer rather than resolved automatically.";
    }
    result.timings_ms = { ...timings, total: ms(now() - t0) };
    return result;
  }

  const clausesInOrder = [...retrieval.matches]
    .map((row) => row.clause)
    .sort(
      (a, b) =>
        contract.clauses.indexOf(a) - contract.clauses.indexOf(b),
    );

  const t2 = now();
  const { facts, meta } = extract(clausesInOrder, categoryRules, rules);
  timings.extract = ms(now() - t2);

  const t3 = now();
  const checks = evaluate({
    facts,
    meta,
    categoryRules,
    rules,
    standardId: categoryRules.standard_id,
  });
  const verdict = aggregate(checks, rules);
  timings.evaluate = ms(now() - t3);

  result.facts = facts;
  result.fact_meta = meta;
  result.checks = checks;
  result.coverage_notes = coverageNotes(checks, facts, categoryRules);
  result.evidence = evidenceBlock(retrieval.matches, meta);

  if (verdict.risk_level === null) {
    // The clause exists but nothing in it could be scored. Say so; do not guess.
    result.status = "NOT_ENOUGH_INFORMATION";
    result.risk_level = "NOT_ENOUGH_INFORMATION";
    result.message = `The ${routing.category} clause is present but none of the ${categoryRules.standard_id} checks could be evaluated from its text.`;
    result.reason = result.message;
  } else {
    result.status = "ASSESSED";
    result.risk_level = verdict.risk_level;
    result.risk_driver = verdict.driver;
    result.reason = assembleReason(
      checks,
      verdict.risk_level,
      categoryRules.standard_id,
      rules,
    );
  }

  // Highlight the requirement behind every check that moved the risk level,
  // plus whatever the user actually asked about.
  const focusIds = new Set(
    checks
      .filter((c) => c.outcome === "MEDIUM" || c.outcome === "HIGH")
      .map((c) => c.id),
  );
  if (routing.sub_aspect) focusIds.add(routing.sub_aspect);
  if (result.standard) {
    result.standard.highlight_spans = standardSpans(
      result.standard,
      checks,
      categoryRules,
      focusIds,
    );
  }

  result.sub_aspect = subAspectBlock(
    routing.sub_aspect,
    routing.sub_aspect_phrase,
    checks,
    routing.category,
    messages,
  );

  result.timings_ms = { ...timings, total: ms(now() - t0) };
  return result;
}
