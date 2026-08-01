#!/usr/bin/env node
/**
 * Latency and throughput for the rule engine.
 *
 *   node tools/benchmark.js                 # 10,000 runs over the whole matrix
 *   node tools/benchmark.js --runs 50000
 *   node tools/benchmark.js --json
 *
 * Measures the same code path the browser executes, in the same runtime family,
 * with no network in it. Per-stage percentiles come from the engine's own
 * timing block rather than from a wrapper, so the breakdown adds up.
 */

import { assess } from "../static/js/engine/pipeline.js";
import { data } from "./run_engine.js";

const CATEGORIES = ["Payment", "Termination", "Data Protection", "Confidentiality"];
const STAGES = ["route", "retrieve", "extract", "evaluate", "total"];

const QUERIES = [
  "",
  "when do we pay?",
  "what is the breach notification time?",
  "is there a cure period?",
  "how long does the confidentiality duty last?",
  "can either party walk away for convenience?",
];

function parseArgs(argv) {
  const out = { runs: 10000, json: false, warmup: 500 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--runs") out.runs = Number(argv[++i]);
    else if (argv[i] === "--warmup") out.warmup = Number(argv[++i]);
    else if (argv[i] === "--json") out.json = true;
  }
  return out;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index];
}

function summarise(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1);
  return {
    n: sorted.length,
    mean: Number(mean.toFixed(4)),
    p50: Number(percentile(sorted, 50).toFixed(4)),
    p95: Number(percentile(sorted, 95).toFixed(4)),
    p99: Number(percentile(sorted, 99).toFixed(4)),
    max: Number((sorted[sorted.length - 1] || 0).toFixed(4)),
  };
}

function buildWorkload() {
  const work = [];
  for (const contractId of Object.keys(data.contracts)) {
    for (const category of CATEGORIES) {
      for (const query of QUERIES) {
        work.push({ contract_id: contractId, category, query });
      }
    }
  }
  return work;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const workload = buildWorkload();
  const samples = Object.fromEntries(STAGES.map((s) => [s, []]));
  const statuses = {};

  for (let i = 0; i < args.warmup; i += 1) {
    assess(workload[i % workload.length], data);
  }

  const started = process.hrtime.bigint();
  for (let i = 0; i < args.runs; i += 1) {
    const result = assess(workload[i % workload.length], data);
    for (const stage of STAGES) {
      const value = result.timings_ms[stage];
      if (typeof value === "number") samples[stage].push(value);
    }
    statuses[result.status] = (statuses[result.status] || 0) + 1;
  }
  const wallMs = Number(process.hrtime.bigint() - started) / 1e6;

  const report = {
    runs: args.runs,
    workload_size: workload.length,
    wall_ms: Number(wallMs.toFixed(2)),
    qps: Number((args.runs / (wallMs / 1000)).toFixed(0)),
    stages: Object.fromEntries(STAGES.map((s) => [s, summarise(samples[s])])),
    statuses,
    node: process.version,
  };

  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const t = report.stages;
  console.log(`Clause Guard engine benchmark — ${report.runs.toLocaleString()} runs`);
  console.log(`  workload      ${report.workload_size} distinct queries, ${report.node}`);
  console.log(`  wall clock    ${report.wall_ms} ms`);
  console.log(`  throughput    ${report.qps.toLocaleString()} queries/sec (single thread)`);
  console.log("");
  console.log("  stage       p50       p95       p99       max");
  for (const stage of STAGES) {
    const s = t[stage];
    console.log(
      `  ${stage.padEnd(10)} ${String(s.p50).padStart(7)}   ${String(s.p95).padStart(7)}` +
        `   ${String(s.p99).padStart(7)}   ${String(s.max).padStart(7)}`,
    );
  }
  console.log("");
  console.log(`  statuses      ${JSON.stringify(report.statuses)}`);
  console.log(`  cost          $0.0000 per query — no model call, no network`);
}

main();
