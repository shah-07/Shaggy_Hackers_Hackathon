/**
 * Bootstrap and wiring.
 *
 * Loads the corpus, drives the engine on demand, and renders whichever result
 * shape came back. The risk level and its evidence are appended to the DOM in
 * the same pass, so one can never appear without the other.
 */

import { assess } from "./engine/pipeline.js";
import { RephraseClient } from "./llm.js";
import { SessionStore } from "./store.js";
import { Telemetry } from "./telemetry.js";
import { clear, el } from "./ui/dom.js";
import { renderEvidence } from "./ui/evidence.js";
import { renderLogDrawer } from "./ui/logdrawer.js";
import { renderMetrics } from "./ui/metrics.js";
import { renderHistory, renderReview } from "./ui/review.js";
import {
  renderChecks,
  renderClarification,
  renderNotEnoughInformation,
  renderNotSupported,
  renderVerdict,
} from "./ui/verdict.js";

const IN_SCOPE = ["Payment", "Termination", "Data Protection", "Confidentiality"];

const dom = {
  contractSelect: document.getElementById("contract-select"),
  categoryList: document.getElementById("category-list"),
  queryInput: document.getElementById("query-input"),
  reviewButton: document.getElementById("review-button"),
  resultRoot: document.getElementById("result-root"),
  historyList: document.getElementById("history-list"),
  storageMode: document.getElementById("storage-mode"),
  metricsDrawer: document.getElementById("metrics-drawer"),
  logDrawer: document.getElementById("log-drawer"),
  toggleMetrics: document.getElementById("toggle-metrics"),
  toggleLogs: document.getElementById("toggle-logs"),
  toggleRephrase: document.getElementById("toggle-rephrase"),
};

const state = {
  data: null,
  category: "Payment",
  result: null,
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

function buildContractOptions() {
  clear(dom.contractSelect);
  for (const contract of Object.values(state.data.contracts)) {
    dom.contractSelect.append(
      el("option", { value: contract.id, text: `${contract.id} · ${contract.title}` }),
    );
  }
}

function buildCategoryButtons() {
  clear(dom.categoryList);
  for (const category of IN_SCOPE) {
    dom.categoryList.append(
      el("button", {
        type: "button",
        class: "control",
        text: category,
        "aria-pressed": String(category === state.category),
        onClick: () => {
          state.category = category;
          buildCategoryButtons();
          runAssessment();
        },
      }),
    );
  }
}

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
  clear(dom.historyList).append(
    ...renderHistory(store.latestPerAssessment(), {
      onSelect: (item) => {
        state.category = item.category;
        dom.contractSelect.value = item.contract_id;
        dom.queryInput.value = "";
        buildCategoryButtons();
        runAssessment();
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
  const result = state.result;
  const root = clear(dom.resultRoot);
  renderStorageMode();
  renderHistoryList();
  renderDrawers();

  if (!result) {
    root.append(
      el("section", { class: "panel raised" }, [
        el("p", { class: "section-label", text: "Ready" }),
        el("p", {
          class: "notice",
          text: "Pick a contract and a clause category, or ask a question. Every result shows the exact clause, the approved standard it was compared against, and the checks that produced the risk level.",
        }),
      ]),
    );
    return;
  }

  if (result.status === "NEEDS_CLARIFICATION") {
    root.append(
      renderClarification(result, {
        onPickCategory: (category) => {
          state.category = category;
          buildCategoryButtons();
          runAssessment();
        },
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
    // The standard is still shown for reference; there is no clause to compare.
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

function runAssessment() {
  const query = dom.queryInput.value.trim();
  state.result = telemetry.observe(
    assess(
      {
        query,
        contract_id: dom.contractSelect.value,
        category: state.category,
      },
      state.data,
    ),
  );

  // Keep the sidebar in step with whatever the router decided.
  if (state.result.contract_id) dom.contractSelect.value = state.result.contract_id;
  if (state.result.category && state.result.category !== state.category) {
    state.category = state.result.category;
    buildCategoryButtons();
  }

  // The risk level is already final. A rewrite, if any, only changes wording.
  state.rewritten = null;
  render();
  maybeRephrase(state.result);

  return state.result;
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
  dom.reviewButton.addEventListener("click", runAssessment);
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
  dom.contractSelect.addEventListener("change", runAssessment);
  dom.queryInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      runAssessment();
    }
  });
  // A background reconnect changes what the audit trail should say, so the
  // whole result panel is redrawn rather than just the pill.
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
        el("p", { class: "notice", text: `${error.message}. Serve the app over HTTP rather than opening the file directly.` }),
      ]),
    );
    return;
  }

  buildContractOptions();
  buildCategoryButtons();
  wire();
  render();

  // The app is fully usable without this; the toggle stays greyed out with the
  // reason when the layer is not configured.
  rephraser.probe().then((available) => {
    dom.toggleRephrase.disabled = !available;
    dom.toggleRephrase.title = available
      ? "Rewrite the reason in plain English. The risk level stays as computed."
      : `Plain-language rewrite unavailable — ${rephraser.reason}`;
    telemetry.log("info", "llm", available ? "layer available" : `layer off — ${rephraser.reason}`);
  });

  store.sync();
  // If the backend was down, keep trying. When it comes back the queued
  // actions replay and the history reconciles without a page reload.
  setInterval(() => {
    if (store.mode !== "server") store.sync();
  }, 5000);

  // Exposed for the demo script and for manual poking in the console.
  window.clauseGuard = {
    assess: (input) => assess(input, state.data),
    state,
    store,
    telemetry,
  };
}

boot();
