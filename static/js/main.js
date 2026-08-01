/**
 * Bootstrap and wiring.
 *
 * Loads the reference corpus, accepts uploaded or pasted contracts, drives the
 * engine on demand, and renders whichever result shape came back. The risk
 * level and its evidence are produced in the same pass, so one can never exist
 * without the other.
 */

import { assess } from "./engine/pipeline.js";
import { RephraseClient } from "./llm.js";
import { SessionStore } from "./store.js";
import { Telemetry } from "./telemetry.js";
import { parseUpload, readFile } from "./upload.js";
import { clear, el } from "./ui/dom.js";
import { renderEvidence } from "./ui/evidence.js";
import { renderLogDrawer } from "./ui/logdrawer.js";
import { renderMetrics } from "./ui/metrics.js";
import { renderHistory, renderReview, renderSummary } from "./ui/review.js";
import { renderTabs } from "./ui/tabs.js";
import {
  renderChecks,
  renderClarification,
  renderNotEnoughInformation,
  renderNotSupported,
  renderVerdict,
} from "./ui/verdict.js";

const IN_SCOPE = ["Payment", "Termination", "Data Protection", "Confidentiality"];
const UPLOAD_KEY = "clause-guard.uploads.v1";

const dom = {
  dropzone: document.getElementById("dropzone"),
  upload: document.getElementById("contract-upload"),
  uploadText: document.getElementById("upload-text"),
  uploadHint: document.getElementById("upload-hint"),
  pasteInput: document.getElementById("paste-input"),
  queryInput: document.getElementById("query-input"),
  reviewButton: document.getElementById("review-button"),
  sampleRow: document.getElementById("sample-row"),
  resultRoot: document.getElementById("result-root"),
  historyList: document.getElementById("history-list"),
  historyClear: document.getElementById("history-clear"),
  storageMode: document.getElementById("storage-mode"),
  metricsDrawer: document.getElementById("metrics-drawer"),
  logDrawer: document.getElementById("log-drawer"),
  toggleMetrics: document.getElementById("toggle-metrics"),
  toggleLogs: document.getElementById("toggle-logs"),
  toggleRephrase: document.getElementById("toggle-rephrase"),
};

const state = {
  data: null,
  contractId: null,
  result: null,
  summary: null,
  lastSummary: null, // kept so a clause can hand the reviewer back to the list
  tab: "verdict",
  comment: "",
  pastedFrom: "",
  rephrase: false,
  rewritten: null,
};

const telemetry = new Telemetry();
const store = new SessionStore();
const rephraser = new RephraseClient({ telemetry });

async function loadData() {
  const names = ["contracts", "standards", "rules", "synonyms"];
  const loaded = await Promise.all(
    names.map((name) =>
      fetch(`data/${name}.json`).then((r) => {
        if (!r.ok) throw new Error(`could not load data/${name}.json`);
        return r.json();
      }),
    ),
  );
  return Object.fromEntries(names.map((name, i) => [name, loaded[i]]));
}

// --- Contracts ---------------------------------------------------------------

function readStoredUploads() {
  try {
    return JSON.parse(localStorage.getItem(UPLOAD_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeStoredUploads() {
  const uploaded = Object.fromEntries(
    Object.entries(state.data.contracts).filter(([, c]) => c.uploaded),
  );
  try {
    localStorage.setItem(UPLOAD_KEY, JSON.stringify(uploaded));
  } catch {
    /* Private-mode browsers can refuse. The session copy still works. */
  }
}

function addContract(source) {
  const contract = parseUpload(source, state.data, state.data.contracts);
  state.data.contracts[contract.id] = contract;
  writeStoredUploads();
  return contract;
}

async function handleFiles(files) {
  const added = [];
  const problems = [];

  for (const file of files) {
    try {
      added.push(addContract(await readFile(file)));
      telemetry.log("info", "upload", `${file.name} loaded`);
    } catch (error) {
      problems.push(error.message);
      telemetry.log("warn", "upload", error.message);
    }
  }

  reportUpload(added, problems);
  if (added.length) {
    state.contractId = added[added.length - 1].id;
    runAssessment();
  }
}

function reportUpload(added, problems) {
  if (added.length) {
    dom.uploadText.textContent =
      added.length === 1 ? added[0].title : `${added.length} contracts loaded`;
  }
  dom.uploadHint.textContent = problems.length
    ? problems.join(" · ")
    : added.length
      ? `${added[0].clauses.length} clause${added[0].clauses.length === 1 ? "" : "s"} detected. Categories were worked out here in the browser.`
      : dom.uploadHint.textContent;
  dom.uploadHint.classList.toggle("hint-problem", problems.length > 0);
  renderSamples();
}

function renderSamples() {
  clear(dom.sampleRow);
  for (const contract of Object.values(state.data.contracts)) {
    const label = contract.uploaded
      ? contract.title.slice(0, 22)
      : `${contract.id} · ${contract.title.split(" ")[0]}`;
    dom.sampleRow.append(
      el("button", {
        type: "button",
        class: "control chip",
        text: label,
        title: contract.title,
        "aria-pressed": String(contract.id === state.contractId),
        onClick: () => {
          state.contractId = contract.id;
          runAssessment();
        },
      }),
    );
  }
}

// --- Rendering ---------------------------------------------------------------

function renderStorageMode() {
  const label =
    store.mode === "server"
      ? "saved to server"
      : store.mode === "local"
        ? "offline — saved locally"
        : "checking…";
  dom.storageMode.textContent = label;
  dom.storageMode.dataset.mode = store.mode;
}

function renderDrawers() {
  if (!dom.metricsDrawer.hidden) {
    renderMetrics(dom.metricsDrawer, telemetry, {
      serverNote:
        "Server-side counters and percentiles are at /metrics. These are the browser's own numbers — the engine runs here.",
    });
  }
  if (!dom.logDrawer.hidden) {
    renderLogDrawer(dom.logDrawer, telemetry, {
      traceId: state.result ? state.result.trace_id : null,
    });
  }
}

function renderHistoryList() {
  const items = store.latestPerAssessment();
  dom.historyClear.hidden = items.length === 0;

  clear(dom.historyList).append(
    ...renderHistory(items, {
      onSelect: (item) => {
        state.contractId = item.contract_id;
        dom.queryInput.value = "";
        runAssessment({ category: item.category });
      },
      onDelete: (item) => {
        store.remove(item.trace_id);
        telemetry.log("info", "review", "review removed", { trace_id: item.trace_id });
      },
    }),
  );
}

function reviewSection(result) {
  return renderReview(result, {
    entries: store.forTrace(result.trace_id),
    storageMode: store.mode,
    comment: state.comment,
    onCommentInput: (value) => {
      state.comment = value;
    },
    onAction: async (action, comment) => {
      await store.record({
        trace_id: result.trace_id,
        contract_id: result.contract_id,
        contract_title: result.contract_title,
        category: result.category,
        status: result.status,
        risk_level: result.risk_level,
        action,
        comment,
        reason: result.reason,
      });
      telemetry.count("review_actions");
      telemetry.log("info", "review", `${action} recorded`, {
        trace_id: result.trace_id,
        storage: store.mode,
      });
      state.comment = "";
      render();
    },
  });
}

/** "← Back to clause review", shown whenever a clause was opened from the list. */
function backButton() {
  if (!state.lastSummary) return null;
  return el("button", {
    type: "button",
    class: "control back-button",
    text: "← Back to clause review",
    onClick: () => {
      state.summary = state.lastSummary;
      state.result = null;
      render();
    },
  });
}

function panelFor(tab, result) {
  switch (tab) {
    case "evidence":
      return renderEvidence(result);
    case "checks":
      return renderChecks(result) || notice("No checks ran for this result.");
    case "review":
      return reviewSection(result);
    default:
      return renderVerdict(result, { rewritten: state.rewritten });
  }
}

function notice(text) {
  return el("section", { class: "panel raised" }, [
    el("p", { class: "notice", text }),
  ]);
}

function render() {
  const root = clear(dom.resultRoot);
  renderStorageMode();
  renderHistoryList();
  renderSamples();
  renderDrawers();

  if (state.summary) {
    root.append(
      renderSummary(state.summary, {
        onSelect: (category) => runAssessment({ category, fromSummary: true }),
        reviewStateFor: (traceId) => {
          const entries = store.forTrace(traceId);
          return entries.length ? entries[entries.length - 1].action : null;
        },
      }),
    );
    return;
  }

  const result = state.result;
  if (!result) {
    root.append(
      el("section", { class: "panel raised" }, [
        el("p", { class: "section-label", text: "Ready" }),
        el("p", {
          class: "notice",
          text: "Upload or paste a contract, or pick one of the provided ones, then press Check Contract. The clause category is worked out from your question. Every result shows the exact clause, the approved standard it was compared against, and the checks that produced the risk level.",
        }),
      ]),
    );
    return;
  }

  const back = backButton();

  if (result.status === "NEEDS_CLARIFICATION") {
    root.append(
      renderClarification(result, {
        onPickCategory: (category) => runAssessment({ category }),
      }),
    );
    if (back) root.prepend(el("div", { class: "verdict-head" }, [back]));
    return;
  }

  if (result.status === "CATEGORY_NOT_SUPPORTED") {
    if (back) root.append(el("div", { class: "verdict-head" }, [back]));
    root.append(renderNotSupported(result), renderEvidence(result), reviewSection(result));
    return;
  }

  if (result.status === "NOT_ENOUGH_INFORMATION") {
    if (back) root.append(el("div", { class: "verdict-head" }, [back]));
    root.append(renderNotEnoughInformation(result));
    if (result.standard) root.append(renderEvidence(result));
    root.append(reviewSection(result));
    return;
  }

  if (back) root.append(el("div", { class: "verdict-head" }, [back]));
  root.append(
    renderTabs(
      state.tab,
      { checks: result.checks.length, evidence: result.evidence?.sources?.length || 0 },
      (tab) => {
        state.tab = tab;
        render();
      },
    ),
    panelFor(state.tab, result),
  );
}

// --- Running the engine ------------------------------------------------------

/**
 * Assess one category, or — when the question did not name one — all of them.
 *
 * The category is never chosen by picking a winner out of a tie: the router
 * hands back candidates, and an unqualified question gets every supported
 * category reviewed instead of one guessed.
 */
function runAssessment({ category = null, fromSummary = false } = {}) {
  const pasted = dom.pasteInput.value.trim();
  if (pasted && pasted !== state.pastedFrom) {
    try {
      const contract = addContract({ name: "Pasted text", text: pasted });
      state.contractId = contract.id;
      state.pastedFrom = pasted;
      reportUpload([contract], []);
    } catch (error) {
      reportUpload([], [error.message]);
      return null;
    }
  }

  if (!state.contractId || !state.data.contracts[state.contractId]) {
    const first = Object.keys(state.data.contracts)[0];
    state.contractId = first || null;
  }
  if (!state.contractId) return null;

  const query = dom.queryInput.value.trim();
  state.rewritten = null;
  state.summary = null;
  if (!fromSummary) state.lastSummary = null;

  const probe = telemetry.observe(
    assess({ query, contract_id: state.contractId, category }, state.data),
  );

  // A genuine near-tie still asks the user. Anything else with no category —
  // including an empty question — gets every category reviewed.
  const ambiguous = probe.routing?.category_method === "ambiguous";
  const unresolved = !category && !probe.category && !ambiguous && probe.contract_id;

  if (unresolved) {
    state.summary = IN_SCOPE.map((name) =>
      telemetry.observe(
        assess({ query, contract_id: state.contractId, category: name }, state.data),
      ),
    );
    state.lastSummary = state.summary;
    state.result = null;
    render();
    return state.summary;
  }

  state.result = probe;
  state.tab = "verdict";
  if (probe.contract_id) state.contractId = probe.contract_id;

  render();
  maybeRephrase(probe);
  return probe;
}

async function maybeRephrase(result) {
  if (!state.rephrase || !rephraser.available || result.status !== "ASSESSED") return;

  const text = await rephraser.rephrase(result);
  if (state.result !== result) return; // A newer assessment landed first.

  state.rewritten = text;
  render();
}

function toggleDrawer(button, drawer) {
  const open = drawer.hidden;
  drawer.hidden = !open;
  button.setAttribute("aria-pressed", String(open));
  renderDrawers();
}

function wire() {
  dom.reviewButton.addEventListener("click", () => runAssessment());
  dom.upload.addEventListener("change", (event) => {
    handleFiles([...event.target.files]);
    event.target.value = "";
  });

  for (const type of ["dragenter", "dragover"]) {
    dom.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dom.dropzone.classList.add("is-dragging");
    });
  }
  for (const type of ["dragleave", "drop"]) {
    dom.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dom.dropzone.classList.remove("is-dragging");
    });
  }
  dom.dropzone.addEventListener("drop", (event) => {
    handleFiles([...(event.dataTransfer?.files || [])]);
  });

  dom.historyClear.addEventListener("click", () => {
    store.clear();
    telemetry.log("info", "review", "history cleared");
  });

  dom.queryInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      runAssessment();
    }
  });

  dom.toggleMetrics.addEventListener("click", () =>
    toggleDrawer(dom.toggleMetrics, dom.metricsDrawer),
  );
  dom.toggleLogs.addEventListener("click", () =>
    toggleDrawer(dom.toggleLogs, dom.logDrawer),
  );
  dom.toggleRephrase.addEventListener("click", () => {
    state.rephrase = !state.rephrase;
    dom.toggleRephrase.setAttribute("aria-pressed", String(state.rephrase));
    state.rewritten = null;
    render();
    if (state.result) maybeRephrase(state.result);
  });

  let lastMode = store.mode;
  store.onChange(() => {
    if (store.mode !== lastMode) {
      if (store.mode === "local") telemetry.count("fallback_events");
      telemetry.log(
        store.mode === "local" ? "warn" : "info",
        "store",
        store.mode === "local"
          ? "backend unreachable — actions are queued locally"
          : "backend reachable — queued actions replayed",
      );
      lastMode = store.mode;
    }
    render();
  });
}

async function boot() {
  try {
    state.data = await loadData();
  } catch (error) {
    dom.resultRoot.append(
      el("section", { class: "panel raised" }, [
        el("p", { class: "section-label", text: "Could not start" }),
        el("p", {
          class: "notice",
          text: `${error.message}. Serve the app over HTTP rather than opening the file directly.`,
        }),
      ]),
    );
    return;
  }

  Object.assign(state.data.contracts, readStoredUploads());
  const uploaded = Object.values(state.data.contracts).find((c) => c.uploaded);
  state.contractId = uploaded ? uploaded.id : Object.keys(state.data.contracts)[0];

  wire();
  render();

  rephraser.probe().then((available) => {
    dom.toggleRephrase.disabled = !available;
    dom.toggleRephrase.title = available
      ? "Rewrite the reason in plain English. The risk level stays as computed."
      : `Plain-language rewrite unavailable — ${rephraser.reason}`;
    telemetry.log(
      "info",
      "llm",
      available ? "layer available" : `layer off — ${rephraser.reason}`,
    );
  });

  store.sync();
  setInterval(() => {
    if (store.mode !== "server") store.sync();
  }, 5000);

  window.clauseGuard = {
    assess: (input) => assess(input, state.data),
    state,
    store,
    telemetry,
  };
}

boot();
