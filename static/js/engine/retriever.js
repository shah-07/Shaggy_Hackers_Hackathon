/**
 * Stage 2 — retrieval.
 *
 * Thirty clauses of controlled legal vocabulary. BM25 with synonym expansion
 * and a category prior beats a neural index here on every axis that matters:
 * accuracy on this corpus, ~1 ms latency, zero cost, zero network.
 *
 * Absence is decided by two independent signals, and both must agree before
 * the pipeline is allowed to say NOT_ENOUGH_INFORMATION.
 */

import { singularize, tokenize } from "./text.js";

function buildIndex(clauses, stopwords, k1, b) {
  const docs = clauses.map((clause) => {
    const tokens = tokenize(clause.text, stopwords);
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
    return { clause, tokens, tf, length: tokens.length };
  });

  const totalLength = docs.reduce((sum, d) => sum + d.length, 0);
  const avgLength = docs.length ? totalLength / docs.length : 0;

  const df = new Map();
  for (const doc of docs) {
    for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) || 0) + 1);
  }

  const N = docs.length;
  const idf = (token) => {
    const n = df.get(token) || 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };

  return { docs, avgLength, idf, k1, b, N };
}

function bm25(index, doc, weightedTerms) {
  const { avgLength, idf, k1, b } = index;
  let score = 0;
  for (const [term, weight] of weightedTerms) {
    const f = doc.tf.get(term);
    if (!f) continue;
    const denom = f + k1 * (1 - b + (b * doc.length) / (avgLength || 1));
    score += weight * idf(term) * ((f * (k1 + 1)) / denom);
  }
  return score;
}

/**
 * Query terms are the user's words at weight 1.0 plus single-word category
 * synonyms at `synonym_weight`. Multi-word synonyms are a routing signal, not
 * a retrieval one — splitting them into tokens leaks unrelated matches.
 */
export function buildQueryTerms(query, category, synonyms, weight) {
  const stops = new Set(synonyms.stopwords || []);
  const terms = new Map();

  const add = (token, w) => {
    if (!token) return;
    terms.set(token, Math.max(terms.get(token) || 0, w));
  };

  for (const token of tokenize(query, stops)) add(token, 1.0);

  if (category) {
    for (const token of tokenize(category, stops)) add(token, 1.0);
    for (const term of (synonyms.categories || {})[category] || []) {
      if (term.includes(" ")) continue;
      add(singularize(term.toLowerCase()), weight);
    }
  }

  return terms;
}

export function retrieve({ contract, category, query }, data) {
  const { synonyms, rules } = data;
  const cfg = rules.retrieval || {};
  const k1 = cfg.k1 ?? 1.5;
  const b = cfg.b ?? 0.75;
  const boost = cfg.category_boost ?? 2.0;
  const floor = cfg.floor ?? 2.0;
  const stops = new Set(synonyms.stopwords || []);

  const index = buildIndex(contract.clauses, stops, k1, b);
  const terms = buildQueryTerms(query, category, synonyms, cfg.synonym_weight ?? 0.6);

  const scored = index.docs
    .map((doc) => {
      const base = bm25(index, doc, terms);
      const matchesCategory = doc.clause.category === category;
      return {
        clause: doc.clause,
        base_score: Number(base.toFixed(4)),
        score: Number((matchesCategory ? base * boost : base).toFixed(4)),
        category_boosted: matchesCategory,
      };
    })
    .sort((a, b2) => b2.score - a.score)
    .map((row, i) => ({ ...row, rank: i + 1 }));

  const declared = scored.filter((row) => row.clause.category === category);
  const topScore = scored.length ? scored[0].score : 0;

  /* The score floor answers one question: does any clause in this contract read
     like a clause of this category? That has to be measured against the
     category's own vocabulary, not the user's phrasing — a question naming the
     contract ("the Freelance Development Agreement") shares common words with
     every clause in it and would drag an absent category over the floor. */
  const categoryTerms = buildQueryTerms("", category, synonyms, cfg.synonym_weight ?? 0.6);
  const categoryScore = index.docs.reduce(
    (best, doc) => Math.max(best, bm25(index, doc, categoryTerms)),
    0,
  );

  const signals = {
    declared_clause_present: declared.length > 0,
    top_score: topScore,
    category_profile_score: Number(categoryScore.toFixed(4)),
    floor,
    score_above_floor: categoryScore >= floor,
  };
  signals.agree_absent = !signals.declared_clause_present && !signals.score_above_floor;
  signals.conflict = !signals.declared_clause_present && signals.score_above_floor;

  return {
    method: "bm25+synonym",
    params: { k1, b, synonym_weight: cfg.synonym_weight ?? 0.6, category_boost: boost },
    query_terms: [...terms.entries()].map(([term, weight]) => ({ term, weight })),
    ranked: scored,
    matches: declared,
    signals,
    present: declared.length > 0,
  };
}
