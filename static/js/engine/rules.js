/**
 * Stage 4 — the rule engine.
 *
 * This is the only thing in the system permitted to decide a risk level.
 * It reads typed facts and the check definitions from rules.json, applies the
 * published ratio table, and takes the worst outcome across checks.
 *
 * No language model is reachable from here, by construction.
 */

const NOT_ADDRESSED = "NOT_ADDRESSED";
const NOT_APPLICABLE = "NOT_APPLICABLE";

export function rankOf(outcome, severity) {
  const rank = (severity.rank || {})[outcome];
  return rank === undefined ? 0 : rank;
}

function bandOutcome(ratio, bands, mode) {
  for (const band of bands) {
    if (mode === "shortfall") {
      if (band.min === null || band.min === undefined || ratio >= band.min) {
        return band.outcome;
      }
    } else if (band.max === null || band.max === undefined || ratio <= band.max) {
      return band.outcome;
    }
  }
  return bands.length ? bands[bands.length - 1].outcome : NOT_ADDRESSED;
}

/**
 * Ratios are described in words, never as a freshly minted percentage.
 *
 * The only digits allowed into generated prose are the ones the extractor took
 * out of the clause and the ones the standard itself states. A computed "47%"
 * would be a number the reader cannot find in either document, so it stays in
 * the structured `ratio` field where its provenance is obvious.
 */
function approxFraction(ratio) {
  const named = [
    [0.75, 0.02, "three quarters of"],
    [2 / 3, 0.02, "two thirds of"],
    [0.5, 0.02, "half"],
    [1 / 3, 0.02, "a third of"],
    [0.25, 0.02, "a quarter of"],
  ];
  for (const [value, tolerance, phrase] of named) {
    if (Math.abs(ratio - value) < tolerance) return phrase;
  }
  if (ratio >= 0.9) return "just short of";
  if (ratio >= 0.76) return "around three quarters of";
  if (ratio >= 0.58) return "around two thirds of";
  if (ratio >= 0.42) return "around half";
  if (ratio >= 0.28) return "around a third of";
  return "well under a third of";
}

const MULTIPLE_WORDS = [
  "",
  "the same as",
  "twice",
  "three times",
  "four times",
  "five times",
  "six times",
];

function approxMultiple(ratio) {
  if (Math.abs(ratio - 1.5) < 0.02) return "one and a half times";
  for (let n = 2; n < MULTIPLE_WORDS.length; n += 1) {
    if (Math.abs(ratio - n) < 0.02) return MULTIPLE_WORDS[n];
  }
  const whole = Math.floor(ratio);
  if (whole >= 1 && whole < MULTIPLE_WORDS.length) {
    return `more than ${MULTIPLE_WORDS[whole]}`;
  }
  return "many times";
}

function withUnit(value, unit) {
  if (!unit) return String(value);
  const singular = value === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit;
  // "3% per month", not "3 % per month".
  return unit.startsWith("%") ? `${value}${singular}` : `${value} ${singular}`;
}

function readableValue(value, unit) {
  if (value === null || value === undefined) return "not stated";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return withUnit(value, unit);
  return String(value).replace(/_/g, " ");
}

/** How the standard's own requirement should read in prose. */
function requirementLabel(check, amount) {
  return check.required_label || withUnit(amount, check.unit);
}

function baseResult(check, meta) {
  return {
    id: check.id,
    label: check.label,
    kind: check.kind,
    expected: check.expected || null,
    found: null,
    ratio: null,
    outcome: NOT_ADDRESSED,
    explanation: "",
    source_heading: meta ? meta.source_heading : null,
    span: meta ? meta.span : null,
    quoted: meta ? meta.matched_text : null,
  };
}

function missing(check, standardId) {
  const row = baseResult(check, null);
  row.outcome = check.missing_outcome || NOT_ADDRESSED;
  row.found = "not addressed in the clause";
  row.explanation =
    check.missing_explanation ||
    `The clause says nothing about ${(check.label || check.id).toLowerCase()}. ${standardId} expects ${check.expected}. No value has been assumed.`;
  return row;
}

function evaluateShortfall(check, value, meta, standardId, severity) {
  const row = baseResult(check, meta);
  const required = check.required;
  const ratio = required === 0 ? 1 : value / required;
  row.ratio = Number(ratio.toFixed(4));
  row.found = readableValue(value, check.unit);
  row.outcome = bandOutcome(ratio, severity.shortfall.bands, "shortfall");
  const requirement = requirementLabel(check, required);
  row.explanation =
    ratio >= 1
      ? `The contract gives ${row.found}, which meets the ${requirement} in ${standardId}.`
      : `The contract gives ${row.found}, ${approxFraction(ratio)} the ${requirement} in ${standardId}.`;
  return row;
}

function evaluateExcess(check, value, meta, standardId, severity) {
  const row = baseResult(check, meta);
  const allowed = check.allowed;
  const ratio = allowed === 0 ? 1 : value / allowed;
  row.ratio = Number(ratio.toFixed(4));
  row.found = readableValue(value, check.unit);
  row.outcome = bandOutcome(ratio, severity.excess.bands, "excess");
  const allowance = requirementLabel(check, allowed);
  row.explanation =
    ratio <= 1
      ? `The contract requires ${row.found}, within the ${allowance} allowed by ${standardId}.`
      : `The contract requires ${row.found}, ${approxMultiple(ratio)} the ${allowance} allowed by ${standardId}.`;
  return row;
}

function evaluateBoolean(check, value, meta, standardId) {
  const row = baseResult(check, meta);
  row.found = readableValue(value);
  if (value === check.expected_value) {
    row.outcome = "PASS";
    row.explanation = `The clause provides ${check.expected}.`;
  } else {
    row.outcome = check.negated_outcome || "HIGH";
    row.explanation =
      check.negated_explanation ||
      `The clause does not provide ${check.expected}, which ${standardId} requires.`;
  }
  return row;
}

function evaluateEnum(check, value, meta, standardId) {
  const row = baseResult(check, meta);
  row.found = readableValue(value);
  row.outcome = (check.outcomes || {})[value] || check.missing_outcome || NOT_ADDRESSED;
  row.explanation =
    (check.value_explanations || {})[value] ||
    (row.outcome === "PASS"
      ? `The clause provides ${check.expected}.`
      : `The clause does not provide ${check.expected}, which ${standardId} requires.`);
  return row;
}

function evaluateBand(check, value, meta, standardId) {
  const row = baseResult(check, meta);
  row.found = readableValue(value, check.unit);
  row.outcome = bandOutcome(value, check.bands, "excess");
  row.explanation =
    row.outcome === "PASS"
      ? `The contract is at ${row.found}, within ${standardId}: ${check.expected}.`
      : `The contract is at ${row.found}. ${standardId} expects ${check.expected}.`;
  return row;
}

function applies(check, facts) {
  const rule = check.applies_if;
  if (!rule) return true;
  const value = facts[rule.fact];
  if ("equals" in rule) return value === rule.equals;
  if ("not_equals" in rule) return value !== rule.not_equals;
  return true;
}

/** Evaluate every check for a category against the extracted facts. */
export function evaluate({ facts, meta, categoryRules, rules, standardId }) {
  const severity = rules.severity;
  const checks = [];

  for (const check of categoryRules.checks || []) {
    if (!applies(check, facts)) {
      const row = baseResult(check, null);
      row.outcome = NOT_APPLICABLE;
      row.found = "not applicable to this clause";
      row.explanation =
        "This check does not apply: the contract gives the Customer no convenience exit to measure.";
      checks.push(row);
      continue;
    }

    if (check.kind === "gated_shortfall") {
      const gate = facts[check.gate_fact];
      if (gate === false) {
        const row = baseResult(check, meta[check.gate_fact]);
        row.outcome = check.gate_false_outcome || "HIGH";
        row.found = "no right to fix a breach";
        row.explanation = check.gate_false_explanation || "";
        checks.push(row);
        continue;
      }
      const value = facts[check.fact];
      checks.push(
        value === null || value === undefined
          ? missing(check, standardId)
          : evaluateShortfall(check, value, meta[check.fact], standardId, severity),
      );
      continue;
    }

    const value = facts[check.fact];
    if (value === null || value === undefined) {
      checks.push(missing(check, standardId));
      continue;
    }

    const factMeta = meta[check.fact];
    switch (check.kind) {
      case "shortfall":
        checks.push(evaluateShortfall(check, value, factMeta, standardId, severity));
        break;
      case "excess":
        checks.push(evaluateExcess(check, value, factMeta, standardId, severity));
        break;
      case "boolean":
        checks.push(evaluateBoolean(check, value, factMeta, standardId));
        break;
      case "enum":
        checks.push(evaluateEnum(check, value, factMeta, standardId));
        break;
      case "band":
        checks.push(evaluateBand(check, value, factMeta, standardId));
        break;
      default:
        checks.push(missing(check, standardId));
    }
  }

  return checks;
}

/** Coverage notes never move the risk level; they explain what was not scored. */
export function coverageNotes(checks, facts, categoryRules) {
  const notes = [];

  for (const check of categoryRules.checks || []) {
    for (const note of check.notes || []) {
      const when = note.when || {};
      if ("equals" in when && facts[when.fact] === when.equals) {
        notes.push({ check_id: check.id, text: note.text });
      }
    }
  }

  for (const row of checks) {
    if (row.outcome === NOT_ADDRESSED) {
      notes.push({
        check_id: row.id,
        text: `${row.label}: not addressed in the clause, so it was not scored.`,
      });
    }
  }

  return notes;
}

/** Clause risk is the worst graded outcome. NOT_ADDRESSED never raises it. */
export function aggregate(checks, rules) {
  const severity = rules.severity;
  const graded = checks.filter(
    (c) => c.outcome !== NOT_ADDRESSED && c.outcome !== NOT_APPLICABLE,
  );

  if (!graded.length) {
    return { risk_level: null, graded_count: 0 };
  }

  let worst = graded[0];
  for (const row of graded) {
    if (rankOf(row.outcome, severity) > rankOf(worst.outcome, severity)) worst = row;
  }

  const rank = rankOf(worst.outcome, severity);
  const level = rank >= 3 ? "HIGH" : rank === 2 ? "MEDIUM" : "LOW";
  return { risk_level: level, graded_count: graded.length, driver: worst.id };
}

/** Assemble the deterministic reason string from the checks that drove the level. */
export function assembleReason(checks, riskLevel, standardId, rules) {
  const severity = rules.severity;
  const driving = checks
    .filter((c) => rankOf(c.outcome, severity) >= 2)
    .sort((a, b) => rankOf(b.outcome, severity) - rankOf(a.outcome, severity));

  if (!driving.length) {
    return `Every scored check matches ${standardId}. Nothing in this clause falls short of the approved standard.`;
  }

  return driving.map((c) => c.explanation).join(" ");
}
