#!/usr/bin/env node
/**
 * CLI shim around the browser engine.
 *
 * The engine exists once, in JavaScript. The Python test-suite drives it
 * through this shim rather than reimplementing it, so there is one behaviour
 * and no chance of the two drifting apart.
 *
 *   echo '{"contract_id":"C-001","category":"Payment"}' | node tools/run_engine.js
 *   node tools/run_engine.js --contract C-001 --category Payment
 *   node tools/run_engine.js --query "when do we pay BrightDesk?"
 *
 * A JSON array on stdin is answered with a JSON array of results, which keeps
 * the 32-cell golden matrix down to a single subprocess call.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assess } from "../static/js/engine/pipeline.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "..", "static", "data");

function loadJSON(name) {
  return JSON.parse(readFileSync(join(DATA_DIR, name), "utf8"));
}

export const data = {
  contracts: loadJSON("contracts.json"),
  standards: loadJSON("standards.json"),
  rules: loadJSON("rules.json"),
  synonyms: loadJSON("synonyms.json"),
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2).replace(/-/g, "_");
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function readStdin() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw || null;
  } catch {
    return null;
  }
}

function run(input) {
  return assess(
    {
      query: input.query || "",
      contract_id: input.contract_id || null,
      category: input.category || null,
    },
    data,
    { trace_id: input.trace_id },
  );
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const stdin = args.contract || args.category || args.query ? null : readStdin();

  let payload;
  if (stdin) {
    payload = JSON.parse(stdin);
  } else {
    payload = {
      query: args.query || "",
      contract_id: args.contract || args.contract_id || null,
      category: args.category || null,
    };
  }

  const results = Array.isArray(payload) ? payload.map(run) : run(payload);
  process.stdout.write(`${JSON.stringify(results, null, args.pretty ? 2 : 0)}\n`);
}

if (process.argv[1] && process.argv[1].endsWith("run_engine.js")) {
  main();
}
