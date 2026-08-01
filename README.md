# Contract Reader

**A contract review assistant that shows its work.**

It reads a contract clause, compares it against the company-approved standard,
assigns a risk level from deterministic rules, and displays the exact evidence
for that decision. When the clause is absent it says so instead of guessing. A
human reviewer makes the final call.

Built for the Intra IUB Hackathon, final round. The specification it was built
to is in [`SPEC.md`](SPEC.md).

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
service, no network access.

<details>
<summary>Without Docker</summary>

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Then open <http://localhost:8000>. Node 22+ is needed for the tests and the
benchmark, not for the app.
</details>

The app starts empty. Drop a contract on the panel or paste its text, then press
**Check Contract**. The eight excerpts supplied by the organisers are in
[`samples/`](samples) as plain text files to drag in.

## What you can do with it

| Do this | What happens |
|---|---|
| Drop `samples/c-001-brightdesk-…txt`, ask *"when do we have to pay?"* | MEDIUM, with the differing phrase underlined on both sides of the comparison |
| Drop `samples/c-003-cloudminds-…txt`, ask *"what is the breach notification time?"* | Routes to Data Protection and leads with check DP.C4 — no category selected by hand |
| Drop `samples/c-007-freelance-…txt`, ask about ending the agreement | It has no termination clause: Not Enough Information, and not one number in the response |
| Ask the C-001 sample about automatic renewal | Out of scope: shows the clause and the standard, produces no risk level |
| Press **Check Contract** with the question empty | Every supported category is reviewed and listed; open one, then **← Back to clause review** |
| Drop any contract of your own | Clauses are split on their headings and categorised in the browser |
| Stop the backend, then review something | The engine keeps working; the action queues locally and the interface says so |
| **×** on a history row, or **Clear** | Removes that review, or the whole history, from SQLite and localStorage |

## Architecture

```
Browser (static ES modules, no build step)
  uploaded text → Router → Retriever → Extractor → Rule engine → Result
                  intent    BM25 +      regex →     checks →      + evidence
                            synonyms    facts       risk level    + timings
                                                          │
                                            Verdict UI ───┴─── Human review
                                                                │
FastAPI + SQLite ←────────── POST /api/session ←────────────────┘
  /health  /metrics  /api/session (GET POST DELETE)   (localStorage if down)
  /api/rephrase
```

Diagrams and a query traced end to end are in
[`docs/architecture.md`](docs/architecture.md).

**The engine runs in the browser.** Contract text does not cross the network in
the default configuration. That is the privacy property, not a performance one.

**There is one engine and it is JavaScript.** The Python test suite drives the
same modules under Node through `tools/run_engine.js`, so there is no second
implementation to keep in step.

## Scope

Four clause categories are scored: **Payment**, **Termination**, **Data
Protection**, **Confidentiality**.

Three more are loaded and deliberately not scored — Automatic Renewal,
Intellectual Property, Limitation of Liability. Asking about them returns
`CATEGORY_NOT_SUPPORTED`: the clause and the standard appear for reference and
no risk level is produced.

## How a decision is made

1. **Route.** Contract by ID, then by fuzzy party name, then by whichever is
   loaded. The category is inferred from the question by weighted term overlap
   with a synonym dictionary and Levenshtein ≤ 2 typo tolerance — there is no
   category picker. An empty question reviews every supported category. Two
   close candidates produce buttons rather than a pick. Sub-aspect phrases map
   onto a single check, so *"does it require encryption of stored data"* targets
   `DP.C3` rather than the whole clause.
2. **Retrieve.** BM25 (`k1=1.5`, `b=0.75`) over the contract's clauses, with
   single-word synonym expansion at 0.6 and a 2.0× category prior. The score
   appears in the interface under "Why this clause?".
3. **Extract.** Declarative patterns from `rules.json` produce typed facts, each
   with its character span and source heading. An unextractable fact is `null`,
   and `null` does not become an assumption.
4. **Evaluate.** Each check compares one fact to one requirement and returns
   PASS, MEDIUM, HIGH, or NOT_ADDRESSED using the published ratio table. Clause
   risk is the worst outcome. NOT_ADDRESSED does not raise it.

### The policy table

Every threshold lives in `static/data/rules.json`, not in code.

| Shortfall — contract gives *less* than required | | Excess — contract demands *more* than allowed | |
|---|---|---|---|
| ratio ≥ 1.0 | PASS | ratio ≤ 1.0 | PASS |
| 0.40 – 0.99 | MEDIUM | 1.01 – 1.50 | MEDIUM |
| < 0.40 | HIGH | > 1.50 | HIGH |

A clause category is defined entirely in that file — a standard ID, its fact
extraction patterns, and its checks. The engine contains no knowledge of
Payment or Confidentiality.

## How made-up answers are prevented

Four layers, each with a test:

1. **No model in the decision path.** No engine module imports outside its own
   directory or references the language layer.
2. **`null` becomes NOT_ADDRESSED.** A silent clause produces a coverage note,
   not a risk finding.
3. **An absent clause returns Not Enough Information**, confirmed by two
   independent signals — the contract's declared clause list, and a retrieval
   floor scored against the category's own vocabulary. When they disagree the
   result is flagged for the reviewer instead of resolved automatically.
4. **The rewrite guard.** When the optional layer is switched on, its output is
   validated token by token: an invented or dropped quantity, a swapped or
   dropped standard ID, output longer than 2.5× the input, or advisory language
   discards the rewrite and restores the deterministic text. Discards are
   counted in the metrics panel.

`tests/test_missing_info.py` makes this mechanical: for every
Not-Enough-Information cell the generated text contains **no digit at all**, and
for every assessed cell every number traces back to either an extracted fact or
a published threshold.

## Interface

A single-page dashboard: upload dropzone and paste box, an optional question
field, **Check Contract**, and four result tabs — Verdict, Evidence, Findings,
Review — beside a session-history sidebar.

Two things about it are load-bearing:

- **The evidence pair.** The contract clause and the approved standard sit side
  by side as inset panels, both verbatim, with the differing phrase underlined
  in each.
- **Typography is semantic.** A serif face is used only for material quoted from
  a document; a sans face for everything the system generated. Both stacks
  resolve locally, so no webfont is fetched.

Risk carries a colour, an uppercase word, and a distinct glyph — never colour
alone. Text colours are checked against WCAG AA in CI, computed from the design
tokens. The header disclaimer has no dismiss control, and no risk level renders
without its review state.

## Results

```
$ python -m pytest -q
280 passed
```

| Suite | What it covers |
|---|---|
| `test_golden.py` | 32/32 contract × category cells · 6 public questions with sub-aspect targeting · MI-02 · 8 out-of-scope |
| `test_missing_info.py` | No fabricated numbers; every fact span points at real text |
| `test_corpus.py` | Clause text byte-identical to Appendix A of SPEC.md (SHA-256 per clause) |
| `test_router.py` | Contract and category resolution, typo tolerance, tie-break-by-asking, sub-aspect mapping |
| `test_rephrase.py` | The rewrite guard, and that the browser and server implementations agree |
| `test_observability.py` | Trace IDs, stage timings, retrieval ranking, benchmark harness |
| `test_ui.py` | Banned vocabulary, permanent disclaimer, review state on every risk screen, no external origins, WCAG AA contrast |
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

~4,000 queries/sec. **$0.0000 per query** — costing in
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

Review actions are written to `localStorage` first, then to the backend. When
the backend is unreachable the action stays queued and the interface reads
*"offline — saved locally"*. A retry replays the queue on reconnect; the store
is idempotent, so nothing duplicates.

Within a review the trail is append-only — changing a decision adds a row rather
than overwriting one. Removing a review deletes its rows from SQLite and
localStorage; a deletion made while the backend is down replays on reconnect.

## The optional language layer

Off by default. Everything above works without it.

**Permitted:** rewriting an already-computed reason string into smoother prose.
**Forbidden:** deciding risk, extracting facts, classifying clauses, answering
questions, summarising contracts, anything that touches the rule engine.

Only the computed narrative and the failing check labels leave the browser. The
contract does not. Configure it in `.env` (see `.env.example`); with no key the
server logs `llm: disabled (no key)`, starts normally, and the toggle is greyed
out with the reason in its tooltip.

## Configuration

Every value is optional — see [`.env.example`](.env.example). The app starts
with no `.env` file.

| Variable | Default | Purpose |
|---|---|---|
| `DB_PATH` | `./clause_guard.db` | SQLite file for review sessions |
| `LLM_ENABLED` | `false` | The optional rephrasing layer |
| `LLM_API_KEY` | *(empty)* | A missing key does not fail startup |

## Layout

```
├── SPEC.md                     the specification this was built to
├── samples/                    the eight provided contracts, as drag-in files
├── static/
│   ├── js/engine/              router · retriever · extractor · rules · pipeline
│   ├── js/ui/                  verdict · evidence · review · tabs · metrics · log drawer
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
- OCR or PDF parsing — uploads are text, Markdown or JSON
- Score clause categories outside the four listed above
- Segment contracts that carry no headings into named clauses; those fall back
  to numbered paragraphs, and a clause matching no category vocabulary is
  reported as uncategorised rather than placed in one
- Guarantee that a language model never hallucinates — it keeps the model out
  of the decision instead

## Deviations from SPEC.md

Four changes were made on request after the specified build:

| Change | SPEC.md says |
|---|---|
| Contracts are uploaded or pasted; the app ships with none | §11.2 shows a contract dropdown |
| No category picker; the category comes from the question | §11.2 shows category buttons in the sidebar |
| A review can be deleted from the history | §11.3 has each action append to the audit trail |
| Named "Contract Reader" | Named "Clause Guard" |

The engine, the policy table, the corpus and the seven hard rules of §1.1 are
unchanged.

## Dataset

Provided by the organisers. All standards belong to Northstar Solutions Ltd.:
eight contract excerpts (`C-001`–`C-008`) and seven clause standards. No real
confidential information is included.

The app ships with no contracts. The provided excerpts are in `samples/` as
plain text, and in `static/data/contracts.json` as the fixture the golden
matrix, the missing-information suite and the benchmark run against. That corpus
is verified byte-for-byte against Appendix A of `SPEC.md` on every CI run.
