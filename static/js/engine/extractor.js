/**
 * Stage 3 — fact extraction.
 *
 * Patterns live in rules.json, not here. This module only knows how to run an
 * ordered list of declarative patterns over clause text and coerce whatever
 * they capture into a typed value with the character span it came from.
 *
 * A fact that cannot be extracted is null. Null never becomes an assumption —
 * it turns into a NOT_ADDRESSED check outcome downstream.
 */

import { parseNumber } from "./text.js";

function compile(pattern) {
  const flags = pattern.flags || "i";
  try {
    return new RegExp(pattern.re, `${flags}d`);
  } catch {
    // `d` (hasIndices) is ES2022; degrade rather than fail.
    return new RegExp(pattern.re, flags);
  }
}

function coerce(rawValue, type, numberWords) {
  switch (type) {
    case "int": {
      const n = parseNumber(rawValue, numberWords);
      return n === null ? null : Math.round(n);
    }
    case "float":
    case "number":
      return parseNumber(rawValue, numberWords);
    case "bool":
      return typeof rawValue === "boolean" ? rawValue : rawValue === "true";
    default:
      return rawValue;
  }
}

function matchFact(definition, clause, numberWords) {
  for (let i = 0; i < (definition.patterns || []).length; i += 1) {
    const pattern = definition.patterns[i];
    const re = compile(pattern);
    const match = re.exec(clause.text);
    if (!match) continue;

    const raw = pattern.group != null ? match[pattern.group] : pattern.value;
    const value = pattern.group != null
      ? coerce(raw, definition.type, numberWords)
      : pattern.value;

    if (value === null || value === undefined) continue;

    const span = match.indices?.[0] ?? [match.index, match.index + match[0].length];
    return {
      value,
      span: [span[0], span[1]],
      matched_text: match[0],
      source_heading: clause.heading,
      pattern_index: i,
    };
  }
  return null;
}

/**
 * Run every fact definition for a category across one or more clauses.
 *
 * Clauses are visited in document order and the first clause that yields a
 * value owns that fact — which is how C-003's five separate data-protection
 * clauses fold into one assessment while each check still cites the heading it
 * actually came from.
 */
export function extract(clauses, categoryRules, rules) {
  const numberWords = rules.number_words || {};
  const facts = {};
  const meta = {};

  for (const [name, definition] of Object.entries(categoryRules.facts || {})) {
    facts[name] = null;
    meta[name] = null;

    for (const clause of clauses) {
      const hit = matchFact(definition, clause, numberWords);
      if (hit) {
        facts[name] = hit.value;
        meta[name] = { ...hit, label: definition.label || name, type: definition.type };
        break;
      }
    }
  }

  return { facts, meta };
}

/** Character spans to highlight, grouped by the clause heading they belong to. */
export function highlightSpansByHeading(meta) {
  const byHeading = new Map();
  for (const entry of Object.values(meta)) {
    if (!entry) continue;
    const list = byHeading.get(entry.source_heading) || [];
    list.push(entry.span);
    byHeading.set(entry.source_heading, list);
  }

  for (const [heading, spans] of byHeading) {
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1]) {
        last[1] = Math.max(last[1], span[1]);
      } else {
        merged.push([span[0], span[1]]);
      }
    }
    byHeading.set(heading, merged);
  }

  return byHeading;
}
