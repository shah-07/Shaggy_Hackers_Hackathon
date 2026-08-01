/**
 * Bootstrap and wiring.
 *
 * Loads the reference corpus, accepts uploaded contracts, drives the engine on
 * demand, and renders whichever result shape came back. The risk level and its
 * evidence are appended to the DOM in the same pass, so one can never appear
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
  contractSelect: document.getElementById("contract-select"),
  upload: document.getElementById("contract-upload"),
  uploadText: document.getElementById("upload-text"),
  uploadHint: document.getElementById("upload-hint"),
  queryInput: document.getElementById("query-input"),
  reviewButton: document.getElementById("review-button"),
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
  result: null,
  summary: null,
  comment: "",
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

// --- Uploaded contracts ------------------------------------------------------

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

async function handleUpload(files) {
  const added = [];
  const problems = [];

  for (const file of files) {
    try {
      const contract = parseUpload(
        await readFile(file),
        state.data,
        state.data.contracts,
      );
      state.data.contracts[contract.id] = contract;
      added.push(contract);
      telemetry.log("info", "upload", `${file.name} → ${contract.id}`, {
        clauses: contract.clauses.length,
      });
    } catch (error) {
      problems.push(error.message);
      telemetry.log("warn", "upload", error.message);
    }
  }

  writeStoredUploads();
  buildContractOptions();

  if (added.length) {
    dom.contractSelect.value = added[added.length - 1].id;
    dom.uploadText.textContent =
      added.length === 1 ? added[0].title : `${added.length} contracts loaded`;
    runAssessment();
  }

  dom.uploadHint.textContent = problems.length
    ? problems.join(" · ")
    : added.length
      ? `${added[0].clauses.length} clause${added[0].clauses.length === 1 ? "" : "s"} detected. Categories were worked out here in the browser.`
      : dom.uploadHint.textContent;
  dom.uploadHint.classList.toggle("hint-problem", problems.length > 0);
}

function buildContractOptions() {
  const current = dom.contractSelect.value;
  clear(dom.contractSelect);

  const uploaded = Object.values(state.data.contracts).filter((c) => c.uploaded);
  const reference = Object.values(state.data.contracts).filter((c) => !c.uploaded);

  const group = (label, contracts) => {
    if (!contracts.length) return;
    const optgroup = el("optgroup", { label });
    for (const contract of contracts) {
      optgroup.append(
        el("option", { value: contract.id, text: `${contract.id} · ${contract.title}` }),
      );
    }
    dom.contractSelect.append(optgroup);
  };

  group("Uploaded", uploaded);
  group("Reference contracts (provided)", reference);

  if (current && state.data.contracts[current]) dom.contractSelect.value = current;
  else if (uploaded.length) dom.contractSelect.value = uploaded[0].id;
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
        dom.contractSelect.value = item.contract_id;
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

function render() {
  const root = clear(dom.resultRoot);
  renderStorageMode();
  renderHistoryList();
  renderDrawers();

  if (state.summary) {
    root.append(
      renderSummary(state.summary, {
        onSelect: (category) => runAssessment({ category }),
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
          text: "Upload a contract, or pick one of the provided ones, and ask a question. The clause category is worked out from what you ask. Every result shows the exact clause, the approved standard it was compared against, and the checks that produced the risk level.",
        }),
      ]),
    );
    return;
  }

  if (result.status === "NEEDS_CLARIFICATION") {
    root.append(
      renderClarification(result, {
        onPickCategory: (category) => runAssessment({ category }),
      }),
    );
    return;
  }

  if (result.status === "CATEGORY_NOT_SUPPORTED") {
    root.append(renderNotSupported(result), renderEvidence(result), reviewSection(result));
    return;
  }

  if (result.status === "NOT_ENOUGH_INFORMATION") {
    const panels = [renderNotEnoughInformation(result)];
    if (result.standard) panels.push(renderEvidence(result));
    panels.push(reviewSection(result));
    root.append(...panels);
    return;
  }

  const checks = renderChecks(result);
  root.append(
    renderVerdict(result, { rewritten: state.rewritten }),
    renderEvidence(result),
    ...(checks ? [checks] : []),
    reviewSection(result),
  );
}

// --- Running the engine ------------------------------------------------------

/**
 * Assess one category, or — when the question did not name one — all of them.
 *
 * The category is never chosen for the user by picking a winner out of a tie:
 * the router hands back candidates, and an unqualified question gets every
 * supported category reviewed instead of one guessed.
 */
function runAssessment({ category = null } = {}) {
  const query = dom.queryInput.value.trim();
  const contractId = dom.contractSelect.value;

  state.rewritten = null;
  state.summary = null;

  const probe = telemetry.observe(
    assess({ query, contract_id: contractId, category }, state.data),
  );

  // A genuine near-tie still asks the user. Anything else with no category —
  // including an empty question — gets every category reviewed.
  const ambiguous = probe.routing?.category_method === "ambiguous";
  const unresolved = !category && !probe.category && !ambiguous && probe.contract_id;

  if (unresolved) {
    // Nothing in the question pinned a category. Review them all.
    state.summary = IN_SCOPE.map((name) =>
      telemetry.observe(
        assess({ query, contract_id: contractId, category: name }, state.data),
      ),
    );
    state.result = null;
    render();
    return state.summary;
  }

  state.result = probe;
  if (probe.contract_id) dom.contractSelect.value = probe.contract_id;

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
  dom.contractSelect.addEventListener("change", () => runAssessment());
  dom.upload.addEventListener("change", (event) => {
    handleUpload([...event.target.files]);
    event.target.value = "";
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
  buildContractOptions();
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
