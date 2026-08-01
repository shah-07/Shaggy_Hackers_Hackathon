/**
 * Stage 1 — intent understanding.
 *
 * Turns a free-text question plus any UI selections into
 * `{contract_id, category, sub_aspect, confidence}`.
 *
 * The rule that matters: when the router cannot separate two candidates it
 * asks the user. It never picks one silently.
 */

import { fuzzyEqual, normalize, singularize, tokenize } from "./text.js";

const CONTRACT_ID_RE = /\bC-0\d{2}\b/i;

function stopwordSet(synonyms) {
  return new Set(synonyms.stopwords || []);
}

/** Section 6.1 — contract resolution: id, then fuzzy name, then the dropdown. */
export function resolveContract(query, selectedContractId, contracts, synonyms) {
  const trace = [];

  const byId = String(query || "").match(CONTRACT_ID_RE);
  if (byId) {
    const id = byId[0].toUpperCase();
    if (contracts[id]) {
      trace.push(`contract id "${id}" found in the query`);
      return { contract_id: id, method: "explicit_id", confidence: 1, trace };
    }
    trace.push(`query mentions ${id}, which is not in the corpus`);
  }

  const normalized = normalize(query);
  if (normalized) {
    const aliases = synonyms.contract_aliases || {};
    let best = null;
    for (const [id, list] of Object.entries(aliases)) {
      if (!contracts[id]) continue;
      for (const alias of list) {
        if (normalized.includes(normalize(alias))) {
          const score = alias.split(" ").length + alias.length / 100;
          if (!best || score > best.score) best = { id, alias, score };
        }
      }
    }

    if (!best) {
      // Fall back to fuzzy single tokens against titles and party names.
      const queryTokens = tokenize(query, stopwordSet(synonyms));
      for (const [id, contract] of Object.entries(contracts)) {
        const nameTokens = tokenize(
          `${contract.title} ${contract.parties.join(" ")}`,
          stopwordSet(synonyms),
        );
        for (const qt of queryTokens) {
          for (const nt of nameTokens) {
            if (nt.length >= 5 && fuzzyEqual(qt, nt, 2, 5)) {
              const score = 0.5;
              if (!best || score > best.score) best = { id, alias: nt, score };
            }
          }
        }
      }
    }

    if (best) {
      trace.push(`matched "${best.alias}" to ${best.id}`);
      return {
        contract_id: best.id,
        method: "fuzzy_name",
        confidence: Math.min(1, 0.6 + best.score / 10),
        trace,
      };
    }
  }

  if (selectedContractId && contracts[selectedContractId]) {
    trace.push(`using the selected contract ${selectedContractId}`);
    return {
      contract_id: selectedContractId,
      method: "ui_selection",
      confidence: 0.9,
      trace,
    };
  }

  trace.push("no contract identified — asking the user");
  return { contract_id: null, method: "unresolved", confidence: 0, trace };
}

/** Weighted term overlap against the synonym dictionary, with typo tolerance. */
export function scoreCategories(query, synonyms, routerConfig) {
  const stops = stopwordSet(synonyms);
  const normalized = normalize(query);
  const queryTokens = tokenize(query, stops);
  const maxDistance = routerConfig.fuzzy_max_distance ?? 2;
  const minLen = routerConfig.min_fuzzy_token_length ?? 5;

  const scores = {};
  const hits = {};

  for (const [category, terms] of Object.entries(synonyms.categories || {})) {
    let score = 0;
    const matched = [];

    // The category's own name is the strongest single signal.
    if (normalized.includes(normalize(category))) {
      score += 2.5;
      matched.push(category.toLowerCase());
    }

    for (const term of terms) {
      const normTerm = normalize(term);
      if (normTerm.includes(" ")) {
        if (normalized.includes(normTerm)) {
          score += 2.0;
          matched.push(term);
        }
        continue;
      }
      const stem = singularize(normTerm);
      let best = 0;
      for (const token of queryTokens) {
        if (token === stem) {
          best = Math.max(best, 1.0);
        } else if (fuzzyEqual(token, stem, maxDistance, minLen)) {
          best = Math.max(best, 0.6);
        }
      }
      if (best > 0) {
        score += best;
        matched.push(term);
      }
    }

    scores[category] = Number(score.toFixed(4));
    hits[category] = matched;
  }

  // A sub-aspect phrase is a strong category signal in its own right. "How
  // fast must they tell us about a breach" is a data-protection question even
  // though "breach" on its own leans towards termination.
  for (const entry of synonyms.sub_aspects || []) {
    if (!(entry.category in scores)) continue;
    for (const phrase of entry.phrases) {
      const normPhrase = normalize(phrase);
      if (normPhrase.includes(" ") && normalized.includes(normPhrase)) {
        scores[entry.category] = Number((scores[entry.category] + 2.0).toFixed(4));
        hits[entry.category].push(phrase);
      }
    }
  }

  return { scores, hits };
}

/** Section 6.3 — map fine-grained phrasing onto one specific check. */
export function resolveSubAspect(query, category, synonyms) {
  const normalized = normalize(query);
  if (!normalized) return null;

  let best = null;
  for (const entry of synonyms.sub_aspects || []) {
    if (entry.category !== category) continue;
    for (const phrase of entry.phrases) {
      const normPhrase = normalize(phrase);
      if (normalized.includes(normPhrase)) {
        const weight = normPhrase.length;
        if (!best || weight > best.weight) {
          best = { check_id: entry.check_id, phrase, weight };
        }
      }
    }
  }
  return best ? { check_id: best.check_id, matched_phrase: best.phrase } : null;
}

/**
 * Full routing pass.
 *
 * `selection` carries whatever the UI has chosen; the query wins when it is
 * confident, the selection is the fallback, and a near-tie is handed back to
 * the user as candidate buttons.
 */
export function route({ query = "", contract_id = null, category = null }, data) {
  const { contracts, synonyms, rules } = data;
  const routerConfig = rules.router || {};
  const margin = routerConfig.tie_break_margin ?? 0.15;
  const trace = [];

  const contract = resolveContract(query, contract_id, contracts, synonyms);
  trace.push(...contract.trace);

  const { scores, hits } = scoreCategories(query, synonyms, routerConfig);
  const ranked = Object.entries(scores)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);

  let resolvedCategory = null;
  let method = "none";
  let confidence = 0;
  let candidates = [];

  if (ranked.length) {
    const [topCategory, topScore] = ranked[0];
    const runnerUp = ranked[1];
    const tooClose = runnerUp && runnerUp[1] >= topScore * (1 - margin);

    if (tooClose) {
      candidates = ranked
        .filter(([, s]) => s >= topScore * (1 - margin))
        .map(([name, score]) => ({ category: name, score, terms: hits[name] }));
      method = "ambiguous";
      trace.push(
        `category is a near tie (${candidates
          .map((c) => `${c.category} ${c.score}`)
          .join(", ")}) — asking the user`,
      );
    } else {
      resolvedCategory = topCategory;
      method = "query_terms";
      confidence = Math.min(1, 0.5 + topScore / 10);
      trace.push(
        `category "${topCategory}" scored ${topScore} on [${hits[topCategory].join(", ")}]`,
      );
    }
  }

  if (!resolvedCategory && method !== "ambiguous" && category) {
    resolvedCategory = category;
    method = "ui_selection";
    confidence = 0.9;
    trace.push(`using the selected category "${category}"`);
  }

  // An explicit UI selection resolves an otherwise ambiguous query.
  if (method === "ambiguous" && category && candidates.some((c) => c.category === category)) {
    resolvedCategory = category;
    method = "ui_selection_breaks_tie";
    confidence = 0.9;
    candidates = [];
    trace.push(`the selected category "${category}" breaks the tie`);
  }

  const subAspect = resolvedCategory
    ? resolveSubAspect(query, resolvedCategory, synonyms)
    : null;
  if (subAspect) {
    trace.push(
      `sub-aspect "${subAspect.matched_phrase}" targets check ${subAspect.check_id}`,
    );
  }

  return {
    contract_id: contract.contract_id,
    contract_method: contract.method,
    category: resolvedCategory,
    category_method: method,
    category_scores: scores,
    category_candidates: candidates,
    sub_aspect: subAspect ? subAspect.check_id : null,
    sub_aspect_phrase: subAspect ? subAspect.matched_phrase : null,
    confidence: Number(Math.min(contract.confidence || 0, confidence || 0).toFixed(3)),
    needs_user_input:
      !contract.contract_id || !resolvedCategory || method === "ambiguous",
    trace,
  };
}
