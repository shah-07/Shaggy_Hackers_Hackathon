# Contract Reader

**A contract review assistant that shows its work.**

It reads one clause of a contract, compares it against the company-approved
standard, assigns a risk level from deterministic rules, and displays the exact
evidence for that decision. When the clause is not there, it says so instead of
guessing. A human reviewer always makes the final call.

Built for the Intra IUB Hackathon, final round. The full specification is in
[`SPEC.md`](SPEC.md).

---

## The one idea

**No language model decides anything.**

Risk comes from a rule engine reading typed facts that a regex pulled out of the
clause, each carrying the character span it came from. A model is optional, off
by default, and permitted exactly one job — rephrasing an already-computed
sentence — with its output checked token by token before it reaches the screen.

Everything else in this repository follows from that.

## Quick start

```bash
git clone <repo-url>
cd Shaggy_Hackers_Hackathon
docker compose up
```

Open <http://localhost:8000>. That is the whole setup — no API key, no external
service, no network access required.

<details>
<summary>Without Docker</summary>

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Then open <http://localhost:8000>. Node 22+ is needed only to run the tests and
the benchmark, not the app.
</details>

## What you should try first

| Do this | Because |
|---|---|
| **Upload a contract** (.txt, .md or .json) | Clauses are split on their headings and categorised in the browser, then reviewed like any other |
| Ask nothing, just press **Check Contract** | Every supported category is reviewed and listed — no category is picked for you |
| Drop `samples/c-001-…txt`, ask *"when do we have to pay?"* | The core loop: MEDIUM, with the differing phrase underlined on both sides |
| Drop `samples/c-003-…txt`, ask *"what is the breach notification time?"* | Routes to Data Protection and leads with check DP.C4 — nothing selected by hand |
| Drop `samples/c-007-…txt`, ask about ending the agreement | It has no termination clause. Not Enough Information, and not one number in the response |
| Ask the C-001 sample about automatic renewal | Out of scope: shows the clause and the standard, refuses to score them |
| Stop the backend, then review something | Keeps working; the action queues locally and the interface says so |
| **×** on a history row, or **Clear** | Removes that review, or the whole history, from SQLite and localStorage |

## Architecture

```
Browser (static ES modules, no build step)
  data/*.json → Router → Retriever → Extractor → Rule engine → Result
                intent    BM25 +      regex →     checks →      + evidence
                          synonyms    facts       risk level    + timings
                                                        │
                                          Verdict UI ───┴─── Human review
                                                              │
FastAPI + SQLite ←────────── POST /api/session ←──────────────┘
  /health  /metrics  /api/session (GET POST DELETE)     (localStorage if down)
  /api/rephrase
```

Diagrams, the sequence of a single query, and the reasoning behind each choice
are in [`docs/architecture.md`](docs/architecture.md).

**The engine runs in the browser.** Contract text never crosses the network in
the default configuration. That is the privacy answer, not a performance one.

**There is one engine and it is JavaScript.** The Python test suite drives the
same modules under Node through `tools/run_engine.js`. A parallel Python
implementation would be a second behaviour to keep in step, and the two would
eventually disagree about the one thing that must never be ambiguous.

## Scope

Four clause categories are scored: **Payment**, **Termination**, **Data
Protection**, **Confidentiality**.

Three are loaded but deliberately not scored — Automatic Renewal, Intellectual
Property, Limitation of Liability. Asking about them returns
`CATEGORY_NOT_SUPPORTED`: the clause and the standard are shown for reference
and no risk level is produced. Fabricating a verdict for a category the system
was not built to judge would be worse than declining.

## How a decision is made

1. **Route.** Contract by ID, then by fuzzy party name, then by whichever is
   loaded. **The category is never selected by hand** — it is inferred from the
   question by weighted term overlap with a synonym dictionary and Levenshtein
   ≤ 2 typo tolerance. Ask nothing and every supported category is reviewed. Sub-aspect phrases map onto a single check, so *"does it
   require encryption of stored data"* targets `DP.C3` rather than the whole
   clause. **Two close candidates produce buttons, not a guess.**
2. **Retrieve.** BM25 (`k1=1.5`, `b=0.75`) over the contract's clauses, with
   single-word synonym expansion at 0.6 and a 2.0× category prior. The score is
   displayed, so the choice of clause is visible rather than asserted.
3. **Extract.** Declarative patterns from `rules.json` produce typed facts, each
   with its character span and source heading. An unextractable fact is `null`,
   and `null` never becomes an assumption.
4. **Evaluate.** Each check compares one fact to one requirement and returns
   PASS, MEDIUM, HIGH, or NOT_ADDRESSED using the published ratio table. Clause
   risk is the worst outcome. NOT_ADDRESSED never raises it.

### The policy table

Every threshold lives in `static/data/rules.json`, not in code.

| Shortfall — contract gives *less* than required | | Excess — contract demands *more* than allowed | |
|---|---|---|---|
| ratio ≥ 1.0 | PASS | ratio ≤ 1.0 | PASS |
| 0.40 – 0.99 | MEDIUM | 1.01 – 1.50 | MEDIUM |
| < 0.40 | HIGH | > 1.50 | HIGH |

Adding a fifth clause category is a JSON edit — a standard ID, its fact
patterns, and its checks. No engine code changes.

## How made-up answers are prevented

Four layers, each independently testable:

1. **No model in the decision path.** A test asserts that no engine module
   imports outside its own directory or mentions the language layer at all.
2. **`null` becomes NOT_ADDRESSED, never a value.** A silent clause produces a
   coverage note, not a risk finding.
3. **An absent clause returns Not Enough Information**, confirmed by two
   independent signals — the contract's declared clause list and a retrieval
   floor scored against the category's own vocabulary. If they disagree, the
   result is flagged for the reviewer rather than resolved automatically.
4. **The rewrite guard.** If the optional layer is switched on, its output is
   validated token by token: an invented or dropped quantity, a swapped
   standard ID, a length blow-up, or advisory language discards the rewrite and
   restores the deterministic text. Discards are counted in the metrics panel.

`tests/test_missing_info.py` makes this mechanical: for every
Not-Enough-Information cell it asserts the generated text contains **no digit
at all**, and for every assessed cell it asserts every number traces back to
either an extracted fact or a published threshold.

## Interface

A single-page review console. Two things about it are load-bearing:

- **The evidence pair.** The contract clause and the approved standard sit side
  by side as inset panels, both verbatim, with the differing phrase underlined
  in each. The comparison *is* the product, so it gets the visual weight.
- **Typography is semantic.** A serif face is used only for material quoted
  from a document; a sans face for everything the system generated. The reader
  can tell at a glance what the document said versus what the machine
  concluded. Both stacks resolve locally — no webfont is fetched.

Risk is never signalled by colour alone: every level carries a colour, an
uppercase word, and a distinct glyph. Every text colour is checked against WCAG
AA in CI, computed from the design tokens themselves.

## Results

```
$ python -m pytest -q
277 passed
```

| Suite | What it proves |
|---|---|
| `test_golden.py` | 32/32 contract × category cells · 6 public questions with sub-aspect targeting · MI-02 · 8 out-of-scope |
| `test_missing_info.py` | No fabricated numbers, anywhere; every fact span points at real text |
| `test_corpus.py` | Clause text is byte-identical to Appendix A of SPEC.md (SHA-256 per clause) |
| `test_router.py` | Contract and category resolution, typo tolerance, tie-break-by-asking, sub-aspect mapping |
| `test_rephrase.py` | The rewrite guard, and that the browser and server implementations agree |
| `test_observability.py` | Trace IDs, stage timings, retrieval ranking, benchmark harness |
| `test_ui.py` | Banned vocabulary, permanent disclaimer, no external origins, WCAG AA contrast |
| `test_api.py` | Health, metrics, append-only audit trail, idempotent replay, restart survival |

### The golden matrix

| Contract | Payment | Termination | Data Protection | Confidentiality |
|---|---|---|---|---|
| C-001 | MEDIUM | LOW | NEI | NEI |
| C-002 | HIGH | HIGH | NEI | HIGH |
| C-003 | NEI | NEI | HIGH | NEI |
| C-004 | LOW | LOW | NEI | LOW |
| C-005 | HIGH | MEDIUM | NEI | NEI |
| C-006 | LOW | HIGH | LOW | NEI |
| C-007 | MEDIUM | NEI | NEI | HIGH |
| C-008 | LOW | HIGH | NEI | LOW |

### Performance

`node tools/benchmark.js --runs 20000`, single thread:

| | route | retrieve | extract | evaluate | **total** |
|---|---|---|---|---|---|
| p50 | 0.167 ms | 0.048 ms | 0.009 ms | 0.003 ms | **0.236 ms** |
| p95 | 0.305 ms | 0.080 ms | 0.017 ms | 0.009 ms | **0.402 ms** |

~4,000 queries/sec. **$0.0000 per query** — full costing in
[`docs/cost.md`](docs/cost.md).

## Observability

Every result carries a trace ID and a per-stage timing breakdown.

- **📊 metrics panel** — queries, p50/p95 per stage, Not-Enough-Information
  rate, review actions, rewrite accept/reject counts, fallback events.
- **⚙ trace log** — every routing decision, retrieval score, and timing for the
  assessment on screen.
- **`GET /metrics`** — backend request mix, per-route latency percentiles,
  persisted review counts by action and risk level.

## Resilience

Review actions are written to `localStorage` first, then to the backend. If the
backend is unreachable the action stays queued and the interface says
*"offline — saved locally"* rather than pretending it saved. A retry replays the
queue on reconnect; the store is idempotent, so nothing duplicates.

The audit trail is append-only — changing a decision adds a row, it never
overwrites one. A reviewer can still remove a review outright (**×** on a
history row, or **Clear**), which deletes it from both SQLite and localStorage;
a deletion made while the backend is down replays on reconnect rather than
being undone by the next sync.

## The optional language layer

Off by default and fully demonstrable without it.

**Permitted:** rewriting an already-computed reason string into smoother prose.
**Forbidden:** deciding risk, extracting facts, classifying clauses, answering
questions, summarising contracts, anything that touches the rule engine.

Only the computed narrative and the failing check labels ever leave the browser.
The contract never does. Configure it in `.env` (see `.env.example`); with no
key the server logs `llm: disabled (no key)`, starts normally, and the toggle
stays greyed out with the reason in its tooltip.

## Configuration

Every value is optional — see [`.env.example`](.env.example). The app starts
with no `.env` file at all.

| Variable | Default | Purpose |
|---|---|---|
| `DB_PATH` | `./clause_guard.db` | SQLite file for review sessions |
| `LLM_ENABLED` | `false` | The optional rephrasing layer |
| `LLM_API_KEY` | *(empty)* | Never fails startup when missing |

## Layout

```
├── SPEC.md                     the specification this was built to
├── samples/                    the eight provided contracts, as drag-in files
├── static/
│   ├── js/engine/              router · retriever · extractor · rules · pipeline
│   ├── js/ui/                  verdict · evidence · review · metrics · log drawer
│   ├── js/upload.js            clause segmentation + deterministic categorising
│   ├── js/llm.js               optional, guarded, off by default
│   └── data/                   contracts · standards · rules · synonyms
├── app/                        FastAPI · SQLite · config · rephrase proxy
├── tests/                      pytest, driving the JS engine under Node
├── tools/                      run_engine.js · benchmark.js
└── docs/                       architecture · cost · demo script
```

## What this does not do

- Give an opinion, or make the final decision — a human does that
- OCR or PDF parsing — uploads must be text, Markdown or JSON
- Score clause categories outside the four listed above
- Guarantee that a language model never hallucinates — it removes the model
  from the decision instead, which is a stronger guarantee than trying

## Dataset

Provided by the organisers. All standards belong to Northstar Solutions Ltd.:
eight contract excerpts (`C-001`–`C-008`) and seven clause standards.

**The app itself ships with no contracts.** It starts empty and reviews only
what you upload or paste. The provided excerpts live in `samples/` as plain
text to drag in, and in `static/data/contracts.json` as the fixture the golden
matrix and the benchmark run against. No real
confidential information is included. The corpus in `static/data/` is verified
byte-for-byte against Appendix A of `SPEC.md` on every CI run.
