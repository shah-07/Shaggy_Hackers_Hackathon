/**
 * Turn an uploaded file into a contract the engine can review.
 *
 * Two jobs: split the document into clauses, and give each clause a category.
 * Both run here in the browser, and the categoriser is the same deterministic
 * term-overlap scorer the router uses on questions — no model is involved, so
 * an uploaded contract is treated exactly like a bundled one.
 */

import { scoreCategories } from "./engine/router.js";

const MD_HEADING = /^#{1,6}\s+(.{2,80})\s*$/;
const NUMBERED_HEADING = /^\s*(?:\d+(?:\.\d+)*\.?\s+)?([A-Z][A-Za-z0-9 &'’\-/()]{2,60})\s*:?\s*$/;
const INLINE_HEADING = /^\s*(?:\d+(?:\.\d+)*\.?\s+)?([A-Z][A-Za-z0-9 &'’\-/()]{2,60})\s*[:—-]\s+(.{10,})$/;

function looksLikeHeading(line) {
  const md = line.match(MD_HEADING);
  if (md) return { heading: md[1].trim(), body: "" };

  const inline = line.match(INLINE_HEADING);
  if (inline) return { heading: inline[1].trim(), body: inline[2].trim() };

  // A short line with no sentence punctuation reads as a heading.
  if (line.length <= 60 && !/[.;]$/.test(line.trim())) {
    const plain = line.match(NUMBERED_HEADING);
    if (plain) return { heading: plain[1].trim(), body: "" };
  }

  return null;
}

/** Split raw text into `{heading, text}` clauses. */
export function segment(raw) {
  const lines = String(raw).replace(/\r\n?/g, "\n").split("\n");
  const clauses = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const heading = looksLikeHeading(trimmed);
    if (heading) {
      if (current && current.text.trim()) clauses.push(current);
      current = { heading: heading.heading, text: heading.body };
      continue;
    }

    if (!current) current = { heading: "Clause 1", text: "" };
    current.text = current.text ? `${current.text} ${trimmed}` : trimmed;
  }
  if (current && current.text.trim()) clauses.push(current);

  // No headings anywhere: fall back to paragraphs so nothing is lost.
  if (!clauses.length) {
    const paragraphs = String(raw)
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter((p) => p.length > 20);
    return paragraphs.map((text, i) => ({ heading: `Clause ${i + 1}`, text }));
  }

  return clauses.map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() }));
}

/**
 * Categorise one clause by term overlap against the synonym dictionary.
 *
 * Returns the category and the score behind it, so the interface can say how
 * confident the split was rather than presenting a guess as a fact.
 */
export function categorise(clause, data) {
  const { scores } = scoreCategories(
    `${clause.heading} ${clause.text}`,
    data.synonyms,
    data.rules.router || {},
  );

  const ranked = Object.entries(scores)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);

  if (!ranked.length) return { category: null, score: 0 };
  return { category: ranked[0][0], score: ranked[0][1] };
}

function slugId(existing) {
  let n = 1;
  while (existing[`U-${String(n).padStart(3, "0")}`]) n += 1;
  return `U-${String(n).padStart(3, "0")}`;
}

/**
 * Parse one uploaded file into a contract object matching contracts.json.
 *
 * JSON files are taken as-is (with categories filled in where missing); text
 * and Markdown are segmented and categorised.
 */
export function parseUpload({ name, text }, data, existingContracts = {}) {
  const id = slugId(existingContracts);
  const title = name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || id;

  let clauses;
  let parties = ["Uploaded document"];
  let note = "";

  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new Error(`${name} is not valid JSON — ${error.message}`);
    }
    const body = Array.isArray(parsed) ? parsed[0] : parsed;
    const source = body.clauses ? body : Object.values(body)[0];
    if (!source || !Array.isArray(source.clauses)) {
      throw new Error(`${name} has no "clauses" array`);
    }
    clauses = source.clauses.map((c) => ({
      heading: c.heading || "Clause",
      text: c.text || "",
      category: c.category,
    }));
    if (source.title) parties = source.parties || parties;
    note = source.dataset_note || "";
    return finalise({ id, title: source.title || title, parties, note, clauses }, data);
  }

  clauses = segment(text);
  if (!clauses.length) throw new Error(`${name} has no readable clause text`);

  return finalise({ id, title, parties, note, clauses }, data);
}

function finalise({ id, title, parties, note, clauses }, data) {
  const categorised = clauses.map((clause) => {
    if (clause.category) return { ...clause, category_score: null };
    const { category, score } = categorise(clause, data);
    return { ...clause, category, category_score: score };
  });

  const uncategorised = categorised.filter((c) => !c.category).length;

  return {
    id,
    title,
    parties,
    uploaded: true,
    dataset_note:
      note ||
      `Uploaded document. ${categorised.length} clause${categorised.length === 1 ? "" : "s"} detected` +
        (uncategorised ? `, ${uncategorised} could not be categorised` : "") +
        ".",
    clauses: categorised,
  };
}

/** Read a File object as text. */
export function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, text: String(reader.result) });
    reader.onerror = () => reject(new Error(`could not read ${file.name}`));
    reader.readAsText(file);
  });
}
