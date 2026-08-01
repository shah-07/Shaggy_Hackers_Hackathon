/** Tiny DOM helpers. Everything is built with textContent, never innerHTML. */

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);

  // el(tag, children) — the attribute bag is optional.
  if (Array.isArray(attrs) || attrs instanceof Node || typeof attrs === "string") {
    children = attrs;
    attrs = {};
  }

  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, String(value));
  }

  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }

  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/**
 * Render text with the given character spans wrapped in <mark>.
 *
 * The text is inserted as text nodes only, so a contract can contain angle
 * brackets without becoming markup.
 */
export function markSpans(text, spans = []) {
  const fragment = document.createDocumentFragment();
  const ordered = [...spans]
    .filter((s) => Array.isArray(s) && s.length === 2 && s[0] < s[1])
    .sort((a, b) => a[0] - b[0]);

  let cursor = 0;
  for (const [start, end] of ordered) {
    const from = Math.max(cursor, Math.min(start, text.length));
    const to = Math.max(from, Math.min(end, text.length));
    if (from > cursor) fragment.append(text.slice(cursor, from));
    if (to > from) fragment.append(el("mark", { text: text.slice(from, to) }));
    cursor = to;
  }
  if (cursor < text.length) fragment.append(text.slice(cursor));

  return fragment;
}

export function formatTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
