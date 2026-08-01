# Demo script

Six minutes, rehearsed. The order matters: show that it works, then show that
it refuses to make things up, then show what happens when the infrastructure
fails.

**Before you start:** `docker compose up -d`, open `http://localhost:8000`,
have a second terminal ready, and have `samples/` open in a file manager — the
app starts empty, so every beat begins by dropping a file on it.

---

## 0:00 — What this is (20 s)

> "Contract Reader reads one clause of a contract, compares it against the
> company-approved standard, and gives a risk level with the evidence for it. A
> human makes the final call — that banner never goes away."

Point at the header strip. Do not linger.

---

## 0:20 — The core loop (60 s)

Drop `samples/c-001-brightdesk-saas-subscription-agreement.txt` on the panel,
type *"when do we have to pay?"*, press **Check Contract**.

> "Medium risk. Fifteen days to pay, against the thirty in STD-PAY-01 — half
> the approved window. Note I never picked a category — that came out of the
> question."

Now point at the two panels side by side.

> "This is the whole product. The contract clause on the left, the approved
> standard on the right, both verbatim, with the differing phrase underlined in
> each. And look at the type: **anything in serif is quoted from a document,
> anything in sans is something the machine wrote.** You can tell at a glance
> what was said versus what was concluded."

Open the **Findings** tab.

> "Four checks. One scored medium, three say *not addressed* — the clause is
> silent on prepayment, dispute rights and late fees. Not addressed never
> raises the risk. It is a coverage note, not a finding."

---

## 1:20 — It understands the question (60 s)

Drop `samples/c-003-cloudminds-data-processing-addendum.txt`, then type into
**Question**:

```
What is the breach notification time?
```

> "Nothing selected by hand. It resolved *CloudMinds* to C-003, routed to Data
> Protection, and — this bit matters — recognised that *breach notification
> time* is specifically check DP.C4, so the answer leads with that check."

Point at the sub-aspect card, then at the six evidence slabs.

> "C-003 has five separate data-protection clauses. They are merged into one
> assessment, and every check still cites the heading it came from. Seventy-two
> hours against forty-eight is medium. The clause as a whole is high, because
> storage encryption is explicitly excluded and deletion runs to ninety days."

Switch to the **Evidence** tab, then open **Why this clause?**

> "Retrieval score, rank, and the category prior — shown, not asserted."

---

## 2:20 — It refuses to guess (90 s) ← *the important minute*

Drop `samples/c-007-freelance-development-agreement.txt`, then ask:

```
How much notice is needed to end this agreement?
```

> "C-007 has no termination clause. So: **Not Enough Information.** No risk
> level, no checks, no comparison — and read the panel: there is not a single
> number in it. There is nothing to quote, so it says nothing."

Then:

> "That is enforced, not just intended. `tests/test_missing_info.py` asserts
> that for every Not-Enough-Information cell the generated text contains no
> digit at all, and that for every assessed cell every number traces back to
> either a fact the extractor pulled out of the clause — with its character
> span — or a threshold published in `rules.json`."

Re-drop the C-001 sample and ask *"what are the automatic renewal terms?"*.

> "Out of scope. It shows the clause and the standard for reference and
> declines to score them. It does not invent a risk level for a category it
> was not built to judge."

---

## 3:30 — Any contract, not a fixed list (40 s)

Drag a contract the system has never seen onto the dropzone (or paste text into
the box) and press **Check Contract** with the question empty.

> "Never seen this document. It split it into clauses on their headings,
> categorised each one here in the browser — the same deterministic scorer that
> reads the questions, no model — and because I asked nothing, it reviewed every
> supported category rather than guessing which one I meant. Anything it could
> not categorise it says so about rather than forcing into a bucket."

Click a row, then **← Back to clause review**.

> "Each one opens with its own evidence and findings, and comes straight back."

---

## 4:10 — Where the risk level comes from (40 s)

Open `static/data/rules.json` in the editor, scroll to `severity`.

> "No language model decides anything here. This table is the policy. Shortfall
> at or above 1.0 passes, 0.4 to 0.99 is medium, below 0.4 is high. Excess is
> the mirror. I can change a threshold in this file and the verdict changes on
> reload — no code, no redeploy."

Scroll to a category block.

> "The fact-extraction patterns and the checks live here too. Adding a fifth
> clause category is a JSON edit. That is also the answer to how it scales."

---

## 4:50 — It survives its own infrastructure failing (40 s)

Second terminal:

```bash
docker compose stop
```

Back in the browser — **do not reload** — run any assessment and click
**Mark for review**.

> "Backend is gone. The engine kept working, because the engine is here, in the
> tab. The action is queued locally and the interface says so rather than
> pretending it saved."

Point at the amber pill. Then:

```bash
docker compose start
```

Wait for the retry tick (~5 s).

> "It reconnects, replays the queue, and the trail drops its *queued locally*
> marker. Nothing lost, nothing duplicated — the store is idempotent on
> replay."

---

## 5:30 — Numbers (30 s)

Click **📊**.

> "Queries, p50 and p95 per stage, the Not-Enough-Information rate, review
> actions, fallback events."

Second terminal:

```bash
node tools/benchmark.js
```

> "p50 around a quarter of a millisecond end to end, p95 under half. About four
> thousand queries a second on one thread. Zero dollars per query — there is no
> metered call in the path at all."

Click **⚙** for the trace log.

> "Every routing decision, retrieval score and timing, keyed by trace ID."

---

## 6:00 — Close (15 s)

> "Deterministic decisions, evidence for every one of them, an honest 'I don't
> know', and a human signing off. The language model is optional, off, and when
> it is on it is only allowed to rephrase — and every rewrite is checked token
> by token before it reaches the screen."

---

## Anticipated questions

**"Show me the language model rejecting something."**
`python -m pytest tests/test_rephrase.py -v`. The provider returns a rewrite
saying 45 days instead of 15; the guard rejects it as an invented number and
restores the deterministic text. The same denylist runs in the browser and on
the server, and a test asserts the two agree.

**"What if the retriever is wrong?"**
Absence needs two independent signals — the contract's own clause list and a
BM25 floor scored against the category's vocabulary. If they disagree the
result is flagged for the reviewer instead of resolved automatically.

**"Is the clause text really verbatim?"**
`python -m pytest tests/test_corpus.py`. It re-parses Appendix A of SPEC.md and
compares SHA-256 per clause. Any drift fails the build.

**"How do I know the 32-cell matrix is real?"**
`python -m pytest tests/test_golden.py -v`. Every contract × category cell,
plus the public questions and the out-of-scope set.

---

## If something breaks

| Symptom | Do this |
|---|---|
| Page will not load | `docker compose up --build`; check `/health` |
| Nothing renders after a click | Open the console; the app logs its own errors |
| Backend down and you wanted it up | The app still works. Say so, and use it as the resilience demo early |
| Devtools open during the outage beat | `ERR_CONNECTION_REFUSED` in the console is the killed backend, not a bug |
| Benchmark is slow on the venue's laptop | `node tools/benchmark.js --runs 2000` |

Have the screen recording ready. If the laptop dies, play it and keep talking.
