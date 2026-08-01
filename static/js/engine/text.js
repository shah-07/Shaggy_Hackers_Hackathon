/**
 * Text primitives shared by the router, retriever and extractor.
 *
 * Deliberately small and dependency-free: the whole engine has to run in a
 * browser tab with no build step and no network.
 */

const CURLY = /[‘’‛]/g;
const CURLY_DOUBLE = /[“”]/g;

/** Lowercase, flatten smart quotes, drop punctuation, collapse whitespace. */
export function normalize(text) {
  return String(text ?? "")
    .replace(CURLY, "'")
    .replace(CURLY_DOUBLE, '"')
    .toLowerCase()
    .replace(/[^a-z0-9%'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Crude but adequate singulariser for a controlled legal vocabulary. */
export function singularize(token) {
  if (token.length > 3 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("ses")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenize(text, stopwords = new Set()) {
  return normalize(text)
    .split(" ")
    .filter(Boolean)
    .map(singularize)
    .filter((t) => t.length > 1 && !stopwords.has(t));
}

/** Levenshtein distance, abandoned early once it exceeds `max`. */
export function levenshtein(a, b, max = Infinity) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowBest = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowBest) rowBest = curr[j];
    }
    if (rowBest > max) return max + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/** True when `a` and `b` are the same word modulo a typo of at most `max`. */
export function fuzzyEqual(a, b, max = 2, minLength = 5) {
  if (a === b) return true;
  if (a.length < minLength || b.length < minLength) return false;
  return levenshtein(a, b, max) <= max;
}

/**
 * Split clause text into sentences, keeping absolute offsets so that a fact
 * extracted from one sentence still points at the right span of the clause.
 */
export function splitSentences(text) {
  const out = [];
  const re = /[^.!?]+[.!?]*/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const leading = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out.push({
      text: trimmed,
      start: m.index + leading,
      end: m.index + leading + trimmed.length,
    });
  }
  return out.length ? out : [{ text, start: 0, end: text.length }];
}

/** Parse "3" or "three" into a number. Returns null when neither. */
export function parseNumber(token, numberWords = {}) {
  if (token == null) return null;
  const raw = String(token).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (Object.prototype.hasOwnProperty.call(numberWords, raw)) return numberWords[raw];
  return null;
}

/** Every numeric token in a string — used by the rephrase guard and NEI tests. */
export function numericTokens(text) {
  return (String(text ?? "").match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

export function titleCaseWords(text) {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}
