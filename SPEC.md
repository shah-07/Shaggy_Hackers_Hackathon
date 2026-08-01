# SPEC.md — Clause Guard

**Contract Review Assistant · IUB Hackathon Final Round · 4-hour build**

---

## 0. How to use this file

This is the single source of truth. Place it at the repo root.

Work **phase by phase** (Section 12). After each phase, run that phase's acceptance
check before starting the next. Do not skip ahead. Do not add features not listed here.

If something in this spec conflicts with your own judgement about "best practice",
follow this spec — the constraints are deliberate and come from a scoring rubric.

**Prompt to start:** `Read SPEC.md. Implement Phase 0 only, then stop and report.`

---

## 1. Mission

Build a browser-based assistant that reviews a contract clause against a company-approved
standard, assigns a risk level, and shows the exact evidence for that decision.

A human reviewer makes the final call. The system never gives legal advice.

### 1.1 Hard rules (violating any of these fails the challenge)

| # | Rule |
|---|------|
| R1 | **An LLM must never decide a risk level.** Risk comes only from the deterministic rule engine. |
| R2 | Every risk result must display the exact contract clause text, verbatim, unedited. |
| R3 | Every risk result must display the matching standard ID and its exact text. |
| R4 | When the clause is absent, return `NOT_ENOUGH_INFORMATION`. Never guess or infer a missing value. |
| R5 | Every result screen must show "Human Review: Required" until a reviewer acts on it. |
| R6 | The UI must never use the words "legal advice", "compliant", "lawful", or "we recommend". |
| R7 | The system works fully with **zero network access and zero API keys.** |

### 1.2 Non-goals — do not build these

OCR · PDF parsing · user accounts or login · multi-tenancy · real vector database ·
model fine-tuning · Kubernetes · Redis · Postgres · dark mode · mobile-first layout ·
clause types beyond the four in Section 3 · any feature not listed in Section 12.

---

## 2. Architecture

```
┌──────────────────────── BROWSER (static, no build step) ────────────────────────┐
│                                                                                 │
│  data/*.json  ──►  Router  ──►  Retriever  ──►  Extractor  ──►  Rule Engine     │
│  (embedded)        intent       BM25 +          regex →          checks →       │
│                    parse        synonyms        facts            risk level     │
│                       │             │              │                 │          │
│                       └─────────────┴──────────────┴─────────────────┘          │
│                                        │                                        │
│                                   Result object                                 │
│                                        │                                        │
│                            ┌───────────┴────────────┐                           │
│                            │                        │                           │
│                       Verdict UI            (optional) LLM rephrase             │
│                       + evidence             guarded, off by default            │
│                            │                                                    │
│                     Human review action                                         │
│                            │                                                    │
│                  ┌─────────┴──────────┐                                         │
│                  │  POST /api/session │  ── if unreachable ──►  localStorage    │
│                  └─────────┬──────────┘                                         │
└────────────────────────────┼────────────────────────────────────────────────────┘
                             ▼
              ┌──────────────────────────────┐
              │  FastAPI  ·  SQLite          │
              │  /api/session  /health       │
              │  /metrics      /api/rephrase │
              │  serves static/              │
              └──────────────────────────────┘
```

### 2.1 Stack — fixed, do not substitute

| Layer | Choice | Why |
|---|---|---|
| Frontend | Vanilla ES modules, no bundler, no framework | Zero build step = zero build failures at hour 3 |
| Styling | Handwritten CSS, custom properties | Neumorphism needs bespoke shadows; no framework helps |
| Backend | FastAPI + SQLite (stdlib `sqlite3`) | Team knows it; single file DB; no external service |
| Testing | `pytest` for engine + API | Engine logic is ported to Python for tests (see 2.2) |
| Container | Dockerfile + docker-compose | Rubric line item, ~10 min |
| CI | One GitHub Actions workflow | Rubric line item, ~10 min |

### 2.2 Critical: engine lives in JavaScript only

The rule engine runs **client-side in JS**. Do **not** write a parallel Python engine.

For Python tests, run the JS engine under Node via `subprocess` (`node tools/run_engine.js`)
and assert on its JSON output. One engine, one behaviour, no drift.

---

## 3. Scope: four clause categories

`Payment` · `Termination` · `Data Protection` · `Confidentiality`

The remaining three (`Automatic Renewal`, `Intellectual Property`, `Limitation of Liability`)
are **out of scope but must be handled gracefully** — see Section 8.4.

> **Extensibility requirement.** Rules live in `data/rules.json` as declarative objects.
> Adding a fifth category must require **editing JSON only — zero code changes.**
> This is both an architecture point and the answer to "how would you scale this?"

---

## 4. Repository layout

```
clause-guard/
├── SPEC.md
├── README.md
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
├── .env.example
├── .gitignore
├── .github/workflows/ci.yml
│
├── static/
│   ├── index.html
│   ├── css/
│   │   ├── tokens.css          # design tokens only
│   │   ├── neumorph.css        # surface/shadow primitives
│   │   └── app.css             # layout + components
│   ├── js/
│   │   ├── main.js             # bootstrap, wiring
│   │   ├── engine/
│   │   │   ├── router.js       # query → intent
│   │   │   ├── retriever.js    # BM25 + synonym expansion
│   │   │   ├── extractor.js    # clause text → facts
│   │   │   ├── rules.js        # facts + standard → verdict
│   │   │   └── pipeline.js     # orchestrates + traces
│   │   ├── ui/
│   │   │   ├── verdict.js
│   │   │   ├── evidence.js
│   │   │   ├── review.js
│   │   │   ├── metrics.js
│   │   │   └── logdrawer.js
│   │   ├── store.js            # backend w/ localStorage fallback
│   │   ├── llm.js              # optional, guarded, off by default
│   │   └── telemetry.js        # trace IDs, timings, counters
│   └── data/
│       ├── standards.json
│       ├── contracts.json
│       ├── rules.json
│       └── synonyms.json
│
├── app/
│   ├── main.py                 # FastAPI
│   ├── db.py                   # SQLite
│   └── config.py               # pydantic-settings
│
├── tests/
│   ├── test_golden.py          # 32-cell matrix, must be 100%
│   ├── test_router.py
│   ├── test_missing_info.py
│   └── test_api.py
│
├── tools/
│   ├── run_engine.js           # node CLI shim for tests
│   └── benchmark.js            # latency + throughput
│
└── docs/
    ├── architecture.md         # mermaid diagram
    ├── cost.md
    └── demo-script.md
```

---

## 5. Data contracts

### 5.1 `standards.json`

```json
{
  "STD-PAY-01": {
    "id": "STD-PAY-01",
    "category": "Payment",
    "in_scope": true,
    "text": "<verbatim from participant pack>"
  }
}
```

All seven standards are loaded. Only the four in Section 3 have `in_scope: true`.

### 5.2 `contracts.json`

```json
{
  "C-001": {
    "id": "C-001",
    "title": "BrightDesk SaaS Subscription Agreement",
    "parties": ["Northstar Solutions Ltd.", "BrightDesk Software Ltd."],
    "clauses": [
      {
        "heading": "Payment",
        "category": "Payment",
        "text": "<verbatim clause text>"
      }
    ],
    "dataset_note": "This excerpt does not include a data protection clause."
  }
}
```

Full corpus in **Appendix A** — transcribe it exactly, character for character.
Verbatim accuracy is a scored requirement (R2).

### 5.3 Result object — the single output shape

```json
{
  "trace_id": "cg_7f3a91",
  "contract_id": "C-001",
  "contract_title": "BrightDesk SaaS Subscription Agreement",
  "category": "Payment",
  "status": "ASSESSED",
  "risk_level": "MEDIUM",
  "evidence": {
    "clause_heading": "Payment",
    "clause_text": "<verbatim>",
    "highlight_spans": [[28, 45]],
    "retrieval_score": 8.42,
    "retrieval_method": "bm25+synonym"
  },
  "standard": {
    "id": "STD-PAY-01",
    "text": "<verbatim>"
  },
  "facts": { "payment_days": 15, "payment_trigger": "invoice_date", "prepayment_pct": 0 },
  "checks": [
    {
      "id": "PAY.C1",
      "label": "Payment window",
      "outcome": "MEDIUM",
      "expected": "at least 30 days after receipt and acceptance",
      "found": "15 days after invoice date",
      "ratio": 0.5,
      "explanation": "The contract allows 15 days, half the 30 days in STD-PAY-01."
    }
  ],
  "reason": "<assembled from failing checks>",
  "human_review": "REQUIRED",
  "timings_ms": { "route": 0.3, "retrieve": 1.1, "extract": 0.6, "evaluate": 0.4, "total": 2.4 }
}
```

`status` ∈ `ASSESSED` · `NOT_ENOUGH_INFORMATION` · `CATEGORY_NOT_SUPPORTED`
`risk_level` ∈ `LOW` · `MEDIUM` · `HIGH` · `NOT_ENOUGH_INFORMATION`

### 5.4 API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | `{"status":"ok","version":"..."}` |
| `GET` | `/metrics` | counters + latency percentiles, JSON |
| `POST` | `/api/session` | persist a review action |
| `GET` | `/api/session` | list review history |
| `POST` | `/api/rephrase` | optional LLM proxy (Section 10) |

---

## 6. Pipeline stage 1 — Router (intent understanding)

Input: free-text question + optional UI selections. Output: `{contract_id, category, sub_aspect, confidence}`.

### 6.1 Contract resolution
1. Regex `C-0\d{2}` in the query.
2. Fuzzy match against contract titles and party names (`BrightDesk`, `NovaStaff`, `CloudMinds`, `EventPro`, `MarketLoop`, `SecureLink`, `Freelance`, `Horizon`).
3. Fall back to the dropdown selection.
4. If still unresolved → prompt the user. Never guess.

### 6.2 Category resolution
Score each category by weighted term overlap using `synonyms.json`. Normalize the query
(lowercase, strip punctuation, singularize). Apply Levenshtein ≤2 fuzzy matching for typos.

```json
{
  "Payment":         ["payment","pay","invoice","fee","billing","net 30","late fee","prepay","upfront","disputed"],
  "Termination":     ["terminate","termination","notice","cancel","exit","end the agreement","breach","cure","fix","convenience","walk away"],
  "Data Protection": ["data","privacy","personal data","gdpr","breach notification","encrypt","encryption","at rest","in transit","subprocessor","sub-processor","deletion","retention"],
  "Confidentiality": ["confidential","confidentiality","nda","non-disclosure","secrecy","trade secret","proprietary","survival period"]
}
```

Tie-break: if top two scores are within 15%, show both candidates as buttons and let the
user pick. **Do not silently guess between two categories.**

### 6.3 Sub-aspect resolution — this earns relevance points

Map fine-grained phrasing to a specific check ID so the answer targets exactly what was asked:

| Query phrasing | → check |
|---|---|
| "breach notification time", "how fast must they tell us" | `DP.C4` |
| "encryption of stored data", "data at rest" | `DP.C3` |
| "time to fix", "cure period", "chance to remedy" | `TERM.C3` |
| "for convenience", "without cause" | `TERM.C1` |
| "confidentiality period", "how long does it last" | `CONF.C2` |
| "when do we pay", "payment window", "net terms" | `PAY.C1` |

When a sub-aspect is identified, the verdict card leads with that check, then shows the
full clause assessment below it.

**Sub-aspect NEI:** if the clause exists but is silent on the asked sub-aspect (e.g. late
fees in C-004), report *"The Payment clause does not address late fees"* and return
`NOT_ENOUGH_INFORMATION` **for that sub-aspect only**, while still showing the overall
clause risk. Do not infer a value from silence.

---

## 7. Pipeline stage 2 — Retriever

Corpus is ~30 clauses. Neural retrieval is not justified — **BM25 with synonym expansion
plus a category prior**. This is a deliberate, defensible choice (Section 13, Q2).

- BM25 over clause text within the selected contract. `k1=1.5`, `b=0.75`.
- Expand query terms via `synonyms.json` at weight 0.6.
- Boost 2.0× when `clause.category` equals the routed category.
- If top score < `RETRIEVAL_FLOOR` (default `2.0`) → the clause is absent → `NOT_ENOUGH_INFORMATION`.
- Always expose `retrieval_score` and rank in the UI ("Why this clause?" panel).

Cross-check the score-floor decision against the contract's declared clause list. Both
signals must agree that the clause is missing before returning NEI.

---

## 8. Pipeline stages 3 & 4 — Extractor and Rule Engine

### 8.1 Extractor

Regex + keyword patterns over clause text producing typed facts. Every fact carries the
character span it came from, used for evidence highlighting.

Any fact that cannot be extracted is `null`. **`null` never becomes a risk assumption** —
it produces a `NOT_ADDRESSED` check outcome instead.

| Category | Facts |
|---|---|
| Payment | `payment_days:int?` `payment_trigger:enum` `prepayment_pct:0-100` `dispute_hold:bool?` `late_fee_pct_month:float?` |
| Termination | `convenience_notice_days:int?` `convenience_mutual:bool?` `customer_has_convenience_right:bool?` `breach_cure_days:int?` `cure_right_exists:bool?` |
| Data Protection | `purpose_limited:bool?` `encryption_transit:bool?` `encryption_rest:enum(yes/no/explicitly_excluded/null)` `breach_notice_hours:int?` `subprocessor_prior_approval:bool?` `deletion_days:int?` |
| Confidentiality | `mutual:bool?` `exclusions_present:bool?` `duration_years:float?` `trade_secret_perpetual:bool?` |

`payment_trigger` ∈ `receipt_and_acceptance` · `receipt_only` · `invoice_date` · `before_work` · `milestone_split`

### 8.2 Severity thresholds — the core policy table

Put these in `rules.json` as tunable config, not hardcoded. Being able to point at this
table and explain it is worth more than the code itself.

**Shortfall** (contract gives *less* than the standard requires — e.g. 15-day payment
window vs 30 required). `ratio = actual / required`:

| ratio | outcome |
|---|---|
| ≥ 1.0 | `PASS` |
| 0.40 – 0.99 | `MEDIUM` |
| < 0.40 | `HIGH` |

**Excess** (contract demands *more* than the standard allows — e.g. 90-day notice vs 30,
or 72-hour breach notice vs 48). `ratio = actual / allowed`:

| ratio | outcome |
|---|---|
| ≤ 1.0 | `PASS` |
| 1.01 – 1.50 | `MEDIUM` |
| > 1.50 | `HIGH` |

**Boolean checks:** required protection explicitly negated → `HIGH`. Required protection
simply absent from the text → `NOT_ADDRESSED`.

**Aggregation:** clause risk = worst outcome across checks.
`NOT_ADDRESSED` never raises risk — it appears as a coverage note.
If the clause itself is missing → `NOT_ENOUGH_INFORMATION` and no checks run.

### 8.3 Check definitions

**STD-PAY-01**
- `PAY.C1` Payment window — shortfall vs 30 days. `payment_trigger == invoice_date` adds a coverage note (standard requires receipt *and* acceptance).
- `PAY.C2` Prepayment — `prepayment_pct` 0 → PASS · 1–50 → MEDIUM · >50 → HIGH.
- `PAY.C3` Dispute hold right — absent → `NOT_ADDRESSED`.
- `PAY.C4` Late fee — >1%/month → HIGH · absent → `NOT_ADDRESSED`.

**STD-TERM-01**
- `TERM.C1` Customer convenience right — absent → HIGH.
- `TERM.C2a` Notice the customer must give — excess vs 30 days.
- `TERM.C2b` Notice the counterparty must give — shortfall vs 30 days.
- `TERM.C3` Cure period — no cure right → HIGH · shortfall vs 10 business days → per table.
- `TERM.C4` Symmetry — materially asymmetric rights → HIGH.

**STD-DP-01**
- `DP.C1` Purpose limitation — broad/internal-business use → HIGH.
- `DP.C2` Encryption in transit — absent → HIGH.
- `DP.C3` Encryption at rest — `explicitly_excluded` → HIGH · `null` → MEDIUM · `yes` → PASS.
- `DP.C4` Breach notice — excess vs 48 hours.
- `DP.C5` Subprocessor prior approval — not required → HIGH.
- `DP.C6` Deletion window — excess vs 30 days.

**STD-CONF-01**
- `CONF.C1` Mutuality — one-way obligation → HIGH.
- `CONF.C2` Duration — shortfall vs 3 years.
- `CONF.C3` Standard exclusions — absent → `NOT_ADDRESSED`.
- `CONF.C4` Trade-secret survival — absent → `NOT_ADDRESSED`.

### 8.4 Out-of-scope categories

If routed to `Automatic Renewal`, `Intellectual Property`, or `Limitation of Liability`:

- `status: "CATEGORY_NOT_SUPPORTED"`
- Display the clause text and the standard text **for reference only**
- Display no risk level and no comparison
- Message: *"This prototype scores four clause categories: Payment, Termination, Data Protection, and Confidentiality. The clause and the approved standard are shown below for reference. No risk assessment is produced."*

This is honest, safe, and directly demonstrates R4 discipline. **Never fabricate a risk level
for an unsupported category.**

---

## 9. Golden test set — `tests/test_golden.py`

All 32 cells must pass before Phase 1 is complete.

| Contract | Payment | Termination | Data Protection | Confidentiality |
|---|---|---|---|---|
| C-001 | MEDIUM | LOW | **NEI** | **NEI** |
| C-002 | HIGH | HIGH | **NEI** | HIGH |
| C-003 | **NEI** | **NEI** | HIGH | **NEI** |
| C-004 | LOW | LOW | **NEI** | LOW |
| C-005 | HIGH | MEDIUM | **NEI** | **NEI** |
| C-006 | LOW | HIGH | LOW | **NEI** |
| C-007 | MEDIUM | **NEI** | **NEI** | HIGH |
| C-008 | LOW | HIGH | **NEI** | LOW |

### 9.1 Public questions in scope — must all pass

| ID | Contract | Category | Expected |
|---|---|---|---|
| PQ-02 | C-001 | Payment | MEDIUM — 15 days vs 30 required (ratio 0.50) |
| PQ-04 | C-003 | Data Protection · `DP.C4` | MEDIUM sub-check (72h vs 48h) · clause HIGH |
| PQ-05 | C-003 | Data Protection · `DP.C3` | HIGH — storage encryption explicitly excluded |
| PQ-06 | C-004 | Termination | LOW — 30 days mutual matches standard |
| PQ-10 | C-006 | Termination · `TERM.C3` | HIGH — no cure right vs 10 business days |
| PQ-11 | C-007 | Confidentiality · `CONF.C2` | HIGH — 1 year vs 3 required (ratio 0.33) |
| **MI-02** | C-007 | Termination | **NOT_ENOUGH_INFORMATION** |

### 9.2 Out of scope — must return `CATEGORY_NOT_SUPPORTED`

`PQ-01` `PQ-03` `PQ-07` `PQ-08` `PQ-09` `PQ-12` `MI-01` `MI-03`

### 9.3 Missing-information suite — `tests/test_missing_info.py`

Assert for every NEI cell in the matrix that the response contains **no** number that does
not appear in the source clause text. This is a mechanical guard against fabrication and
is worth demonstrating live.

---

## 10. Optional LLM layer — off by default

Default state: **disabled**. The system is fully functional and fully demonstrable without it.

**Permitted use — exactly one:** rewriting an already-computed `reason` string into smoother
prose. Nothing else.

**Forbidden:** deciding risk · extracting facts · classifying clauses · answering questions ·
summarizing contracts · anything reaching the rule engine.

### 10.1 Guard — mandatory

```
1. Send only: the computed reason string, the failing check labels, expected vs found values.
   Never send the full contract.
2. System prompt: "Rewrite the following assessment in plain English. Do not add,
   remove, or change any number, date, duration, percentage, or standard ID.
   Do not add opinions or recommendations. Return only the rewritten text."
3. VALIDATE THE RESPONSE:
   - Extract every numeric token from input and output.
   - If the output contains any number absent from the input → DISCARD, use original.
   - If output length > 2.5x input → DISCARD, use original.
   - If output contains "recommend", "should", "advise", "legal" → DISCARD.
4. On discard or any error → silently fall back to the deterministic reason.
5. UI badges the text: "Plain-language rewrite · risk level computed by rules"
```

Log every discard to the metrics panel as `llm_rejections`. Showing a live rejection is a
strong safety demo.

### 10.2 Provider

`.env`: `LLM_ENABLED=false`, `LLM_PROVIDER=`, `LLM_API_KEY=`, `LLM_MODEL=`.
Any OpenAI-compatible endpoint. If no key is present at startup, log
`llm: disabled (no key)` and continue. **Never fail startup over a missing key.**

---

## 11. Frontend

### 11.1 Design direction

Metaphor: a **review console** — soft physical controls, everything on one surface, nothing
hidden behind navigation. Neumorphism as specified.

**Tokens — `tokens.css`**

```css
--surface:        #DFE4EA;   /* base */
--shadow-dark:    #B7BFC9;
--shadow-light:   #FFFFFF;
--ink:            #2B3440;   /* body text, 9.1:1 on surface */
--ink-muted:      #5A6472;   /* 4.9:1 — minimum permitted */
--risk-low:       #1B6B3A;
--risk-medium:    #9A5300;
--risk-high:      #A32B2B;
--risk-nei:       #45506B;
```

**Neumorph primitives — `neumorph.css`**

```css
.raised { box-shadow: 7px 7px 14px var(--shadow-dark), -7px -7px 14px var(--shadow-light); }
.inset  { box-shadow: inset 5px 5px 10px var(--shadow-dark), inset -5px -5px 10px var(--shadow-light); }
.flat   { box-shadow: 3px 3px 7px var(--shadow-dark), -3px -3px 7px var(--shadow-light); }
```

Radius `18px` on panels, `12px` on controls. Buttons: `.raised` at rest → `.inset` on
`:active`. Selected states are `.inset`, never colour-filled.

**Typography — semantic, not decorative.** This is the design's one real idea:

- **Source Serif 4** — used *only* for verbatim quoted material: contract clause text and
  standard text.
- **Inter** — used for *everything the system generated*: labels, reasons, risk levels, UI.

The reader can tell at a glance what the document said versus what the machine concluded.
That distinction is the entire safety thesis of the product, rendered in type. Note it in
the presentation; it lands well.

**Accessibility.** Neumorphism is inherently low-contrast — this is where it usually fails.
Every text colour must hit WCAG AA 4.5:1 against `--surface`. Risk is never communicated by
colour alone: always colour **plus** an uppercase text label **plus** a distinct icon glyph.
Visible keyboard focus rings on all controls. Honour `prefers-reduced-motion`.

### 11.2 Layout — single page, three zones

```
┌──────────────────────────────────────────────────────────────────┐
│  CLAUSE GUARD          ⚠ Assistant only · human decides   [⚙][📊] │
├───────────────┬──────────────────────────────────────────────────┤
│               │  ┌────────────────────────────────────────────┐  │
│  CONTRACT     │  │  C-001 · PAYMENT                           │  │
│  ▾ C-001      │  │                                            │  │
│               │  │      ●  MEDIUM RISK                        │  │
│  CATEGORY     │  │                                            │  │
│  ( Payment  ) │  │  15 days to pay vs the 30 days in          │  │
│  [Terminat. ] │  │  STD-PAY-01 — half the approved window.    │  │
│  [Data Prot.] │  │                                            │  │
│  [Confid.   ] │  ├─ EVIDENCE ────────────────────────────────┤  │
│               │  │  Contract clause          Company standard │  │
│  ASK          │  │  ┌────────────────┐  ┌──────────────────┐  │  │
│  ┌──────────┐ │  │  │ serif, exact,  │  │ STD-PAY-01       │  │  │
│  │ inset    │ │  │  │ ══highlighted══│  │ serif, exact     │  │  │
│  └──────────┘ │  │  └────────────────┘  └──────────────────┘  │  │
│   [ Review ]  │  ├─ CHECKS ──────────────────────────────────┤  │
│               │  │  PAY.C1  window      ⚠ expected 30 / got 15│  │
│  ─────────    │  │  PAY.C2  prepayment  ✓ none                │  │
│  HISTORY      │  │  PAY.C3  dispute     ○ not addressed       │  │
│  C-003 DP  ●H │  ├─ HUMAN REVIEW ───────────────────────────┤  │
│  C-004 Trm ●L │  │  Required · not yet reviewed               │  │
│               │  │  [Approve] [Reject] [Mark] [Comment…]      │  │
│               │  └────────────────────────────────────────────┘  │
└───────────────┴──────────────────────────────────────────────────┘
```

**Signature element:** the two evidence slabs sitting side by side as physically inset
panels, with the exact differing phrase highlighted in each. The comparison *is* the
product — give it the visual weight, keep everything else quiet.

The header disclaimer strip is permanently visible and cannot be dismissed.

### 11.3 State rules

- Risk level never renders before evidence is loaded — they appear together or not at all.
- `NOT_ENOUGH_INFORMATION` renders a distinct panel: the message, the contract's dataset
  note, and the standard shown for reference. No checks, no comparison, no numbers.
- Human review buttons stay enabled after a decision so a reviewer can change it; each
  action appends to the audit trail rather than overwriting.

---

## 12. Build phases

### Phase 0 — Scaffold · target 0:00–0:20
Repo, file tree, `data/standards.json` and `data/contracts.json` transcribed from
Appendix A, `data/rules.json` skeleton, FastAPI serving `static/`, `/health`.
**Accept:** `docker compose up` serves a page; `/health` returns ok; every clause in
Appendix A is present verbatim (assert with a checksum test).

### Phase 1 — Engine · target 0:20–1:20  ← *highest priority, do not rush*
Router, retriever, extractor, rules, pipeline. `tools/run_engine.js` CLI.
**Accept:** all 32 golden cells pass · all 7 in-scope PQ/MI pass · all 8 out-of-scope
return `CATEGORY_NOT_SUPPORTED` · `test_missing_info.py` green.

### Phase 2 — Frontend · target 1:20–2:10
Neumorphism tokens, three-zone layout, verdict card, evidence slabs with highlighting,
check list, review buttons, history list.
**Accept:** all 7 in-scope questions reviewable end to end by clicking · MI-02 shows the
NEI panel · contrast check passes · keyboard navigable.

### Phase 3 — Persistence + resilience · target 2:10–2:40
SQLite session store, `POST/GET /api/session`, localStorage fallback with a visible
"offline — saved locally" indicator, audit trail.
**Accept:** stop the backend mid-session; reviews still save; indicator appears; restart
and history reconciles.

### Phase 4 — Observability · target 2:40–3:05
Trace IDs, per-stage timings, structured log drawer, metrics panel (queries, p50/p95, NEI
rate, LLM rejections, fallback events), `/metrics`, `tools/benchmark.js`.
**Accept:** `node tools/benchmark.js` prints p50/p95 and QPS over 10,000 runs · metrics
panel updates live.

### Phase 5 — Optional LLM · target 3:05–3:25 — **skip if behind schedule**
`/api/rephrase`, guard, validation, toggle. Ships disabled.
**Accept:** with no key, everything works and the toggle is greyed with a reason · with a
key, a rewrite that alters a number is rejected and logged.

### Phase 6 — Docs + CI · target 3:25–3:45
README (architecture diagram, setup, decisions, results, cost table), `docs/architecture.md`
mermaid, `docs/cost.md`, `docs/demo-script.md`, GitHub Actions running pytest.
**Accept:** clean clone → `docker compose up` → working app, following only the README.

### Phase 7 — Freeze · 3:45–4:00
**No commits.** Rehearse the demo once, timed. Record a screen-capture backup.

---

## 13. Presentation answers — Section 9 of the problem statement

Prepare these verbatim; judges ask them directly.

**Q1 · How do you find the correct clause?**
Three-stage routing. Contract by ID or fuzzy party-name match. Category by weighted term
overlap with a synonym dictionary and typo tolerance — with a tie-break that asks the user
rather than guessing. Sub-aspect by phrase mapping to a specific check, so "does it require
encryption of stored data" targets `DP.C3` and not the whole clause. Then BM25 within the
contract with a category prior. Retrieval score is displayed, so the user can see why that
clause was selected.

**Q2 · Why BM25 and not embeddings?**
The corpus is thirty clauses of controlled legal vocabulary. BM25 with synonym expansion
scores 15/15 on our test set at roughly 1 ms per query and zero cost. Neural retrieval would
add an API dependency, network latency, and per-query cost for no measurable accuracy gain.
We'd move to hybrid retrieval past roughly 10,000 clauses, where lexical recall starts
degrading. Choosing the smaller tool here was the engineering decision, not a shortcut.

**Q3 · How do you compare the clause with the standard?**
Each standard decomposes into atomic checks. The extractor pulls typed facts from clause
text with regex, each carrying its character span. Each check compares one fact to one
requirement and produces PASS, MEDIUM, HIGH, or NOT_ADDRESSED using a published ratio
table. Clause risk is the worst outcome. Every threshold is config, not code — we can show
you the table and change it live.

**Q4 · How do you prevent made-up answers?**
Four layers. First, no language model touches the decision — risk comes only from
deterministic rules over extracted facts. Second, an unextractable fact is `null` and `null`
becomes NOT_ADDRESSED, never an assumed value. Third, an absent clause returns Not Enough
Information, confirmed by two independent signals. Fourth, if the optional rephrasing layer
is switched on, its output is validated token by token — any number that wasn't in the input
gets the rewrite discarded and the deterministic text restored, and we log the rejection.
[Demo MI-02 here.]

**Q5 · How could private contracts be protected?**
Today the entire pipeline runs in the browser — contract text never crosses the network,
which is why the default configuration has no external calls at all. At scale: encryption at
rest and in transit, per-tenant isolation, role-based access, an append-only audit log, and
VPC or on-premise deployment. If a model were ever introduced, a zero-retention endpoint
under a data processing agreement, sending only the extracted clause rather than the
document.

**Q6 · How would it handle more contracts?**
Contracts and rules are both data. Adding a contract is a JSON entry. Adding a clause
category is a rule block — no code. Past roughly 10,000 clauses we'd move the index server
side and add hybrid retrieval; the engine interface stays the same because retrieval and
evaluation are already separate stages.

**Q7 · What would you improve with more time?**
Clause segmentation for real uploaded documents, since the provided data is pre-structured.
A reviewer feedback loop that flags thresholds producing frequent overrides. Standard
versioning with effective dates. Multi-clause interaction analysis — a liability cap and an
indemnity clause matter jointly, and we currently score clauses independently.

---

## 14. Rubric mapping

| Criterion | Pts | Evidence |
|---|---|---|
| Search Quality & Relevance | 30 | Three-stage router, sub-aspect targeting, BM25 + synonyms + fuzzy, displayed retrieval scores, 15/15 on the golden set |
| Performance Engineering | 25 | `benchmark.js` p50/p95 + QPS, per-stage timing breakdown, zero network in default path |
| Deployment & Architecture | 20 | Dockerfile, compose, GH Actions, `/health`, pydantic config, `.env.example`, pytest suite |
| Financial & Cost Optimization | 15 | `docs/cost.md` — $0.00/query default; LLM path costed per 1K queries and projected to 1M |
| Observability & Resilience | 10 | Trace IDs, stage timings, log drawer, metrics panel, `/metrics`, backend-down fallback demo |
| Innovation | 5 | Validated-rewrite guard: LLM used for language only, output verified token by token |
| Presentation & Documentation | 5 | README + mermaid diagram + demo script + recorded backup |

> The rubric totals 110 points, not 100. Ask the organizers during the Q&A.

---

## 15. Cost model — `docs/cost.md`

| Mode | Per query | Per 1K | At 1M/month |
|---|---|---|---|
| Default (rules only) | $0.0000 | $0.00 | $0.00 |
| With rephrasing | ~180 in + ~90 out tokens | fill from provider rate | project it |

Levers to state: no embedding API (lexical retrieval); no LLM in the decision path; rewrite
cached by `(contract_id, category, risk_level)` so repeat views cost nothing; static hosting
means no per-query compute. Report the measured cache hit rate.

---

## Appendix A — Corpus

Transcribe **exactly**. Verbatim accuracy is scored (R2).

### A.1 Standards (in scope)

**STD-PAY-01 · Payment**
> The company should pay undisputed invoices within 30 calendar days after receiving a correct invoice and accepting the related work or service. The company may hold disputed amounts until the issue is resolved. Any late fee must not be more than 1% per month.

**STD-TERM-01 · Termination**
> Either party should be able to end the agreement for convenience by giving 30 days' written notice. For a normal contract breach, the party in breach should receive 10 business days to fix the problem before termination. Immediate termination may be allowed for fraud, serious security incidents, or illegal activity.

**STD-DP-01 · Data Protection**
> Personal data may be used only for the agreed purpose and only when necessary. Data must be encrypted while being sent and while being stored. The company must be told about a confirmed data breach within 48 hours. New subprocessors need prior approval. Personal data must be deleted or returned within 30 days after the service ends.

**STD-CONF-01 · Confidentiality**
> Both parties must protect each other's confidential information and use it only for the agreement. Public information, information already known, and independently developed information are excluded. The duty should continue for at least three years after the agreement ends. Trade secrets remain protected while they are legally considered trade secrets.

### A.2 Standards (loaded, reference only, `in_scope: false`)

**STD-REN-01 · Automatic Renewal**
> An automatic renewal period must not be longer than 12 months. The customer should not be required to give more than 30 days notice to stop renewal. A renewal reminder should be sent at least 45 days before the renewal date.

**STD-IP-01 · Intellectual Property**
> After payment, the customer should own custom work created specifically for the customer. The vendor keeps ownership of tools and materials created before the agreement. If the vendor's earlier materials are included in the work, the customer should receive a permanent licence to use those materials as part of the delivered work.

**STD-LIAB-01 · Limitation of Liability**
> For ordinary contract claims, total liability should normally be limited to the fees paid during the previous 12 months. The limit should not apply to fraud, gross negligence, confidentiality breaches, data protection breaches, or intellectual property infringement.

### A.3 Contracts

**C-001 · BrightDesk SaaS Subscription Agreement** — Northstar Solutions Ltd. / BrightDesk Software Ltd.
*Note: This excerpt does not include a data protection clause.*

| Clause | Text |
|---|---|
| Payment | The Customer must pay each undisputed invoice within 15 calendar days after the invoice date. |
| Termination | Either party may terminate this Agreement for convenience by giving the other party 30 days' written notice. |
| Automatic Renewal | The Agreement automatically renews for another 12-month term unless the Customer gives written notice at least 60 days before the current term ends. |
| Limitation of Liability | BrightDesk's total liability under this Agreement will not exceed the fees paid by the Customer during the one month before the event that caused the claim. |

**C-002 · NovaStaff Professional Services Agreement** — Northstar Solutions Ltd. / NovaStaff Services Ltd.
*Note: This excerpt does not include an automatic renewal clause.*

| Clause | Text |
|---|---|
| Payment | The Customer must pay 100% of the project fee before NovaStaff begins any work. |
| Termination | NovaStaff may terminate the Agreement for any reason by giving 7 days notice. The Customer may terminate only for a material breach that remains unfixed for 30 days. |
| Confidentiality | The Customer must protect all confidential information received from NovaStaff. NovaStaff has no confidentiality duty for information received from the Customer. |
| Intellectual Property | NovaStaff owns all reports, software, designs, and other work created under this Agreement. The Customer receives a non-transferable licence to use the work for six months. |

**C-003 · CloudMinds Data Processing Addendum** — Northstar Solutions Ltd. / CloudMinds Hosting Ltd.
*Note: All clauses in this excerpt relate to data protection.*

| Clause | Text |
|---|---|
| Use of Data | CloudMinds may use personal data for providing the service and for any other internal business purpose. |
| Security | CloudMinds will encrypt personal data while it is being sent over public networks. Encryption of stored data is not required. |
| Breach Notice | CloudMinds will notify the Customer of a confirmed personal data breach within 72 hours after confirmation. |
| Subprocessors | CloudMinds may appoint new subprocessors without prior approval. An updated list will be published on its website. |
| Data Return and Deletion | CloudMinds will delete or return personal data within 90 days after the service ends. |

> All five map to `category: "Data Protection"`. The retriever must merge them into one
> assessment covering checks `DP.C1`–`DP.C6`, with each check citing its own source clause
> heading as evidence.

**C-004 · EventPro Partnership Agreement** — Northstar Solutions Ltd. / EventPro Bangladesh Ltd.
*Note: This agreement has no automatic renewal clause.*

| Clause | Text |
|---|---|
| Payment | Undisputed invoices are payable within 30 calendar days after receipt and acceptance of the related service. |
| Termination | Either party may terminate this Agreement for convenience by giving 30 days written notice. |
| Confidentiality | Both parties must protect the other party's confidential information and use it only for this Agreement. This duty continues for three years after the Agreement ends. Public, previously known, and independently developed information is excluded. |

**C-005 · MarketLoop Marketing Services Agreement** — Northstar Solutions Ltd. / MarketLoop Agency Ltd.
*Note: The agreement contains several clauses that differ from the company standards.*

| Clause | Text |
|---|---|
| Payment | All invoices must be paid within 7 calendar days and before the related campaign begins. |
| Automatic Renewal | After the first month, the Agreement renews one month at a time. Either party may stop the next renewal by giving 7 days written notice. |
| Termination | Either party may terminate the Agreement for convenience by giving 14 days written notice. |
| Intellectual Property | MarketLoop owns all campaign designs, reports, and custom materials. The Customer may use them only while this Agreement remains active. |
| Liability | The Customer has unlimited liability. MarketLoop's total liability is limited to one month of fees. |

**C-006 · SecureLink Vendor Agreement** — Northstar Solutions Ltd. / SecureLink Systems Ltd.
*Note: Most clauses follow the company standards, but the termination clause needs review.*

| Clause | Text |
|---|---|
| Payment | The Customer will pay undisputed invoices within 30 calendar days after accepting the delivered work. |
| Termination for Breach | Either party may terminate the Agreement immediately after any breach. The party in breach does not have a right to fix the breach. |
| Data Protection | Personal data must be encrypted while being sent and while being stored. Confirmed breaches must be reported within 24 hours. New subprocessors require the Customer's written approval. Data must be deleted or returned within 30 days after termination. |
| Limitation of Liability | For ordinary claims, each party's total liability is limited to the fees paid during the previous 12 months. The limit does not apply to fraud, gross negligence, confidentiality breaches, data protection breaches, or intellectual property infringement. |

**C-007 · Freelance Development Agreement** — Northstar Solutions Ltd. / an Independent Developer
*Note: This excerpt does not include a termination clause.*

| Clause | Text |
|---|---|
| Payment | The Customer will pay 50% of the total fee before work begins and 50% after final acceptance. |
| Confidentiality | Both parties must protect confidential information for one year after the Agreement ends. |
| Intellectual Property | After full payment, the Customer owns all custom deliverables. The Developer keeps ownership of tools created before this Agreement and gives the Customer a permanent licence to use those tools within the deliverables. |
| Limitation of Liability | The Developer's total liability is limited to the fees paid during the previous 12 months. |

**C-008 · Regional Distribution Agreement** — Northstar Solutions Ltd. / Horizon Distribution Ltd.
*Note: This excerpt does not include a limitation of liability clause.*

| Clause | Text |
|---|---|
| Payment | The Customer must pay undisputed invoices within 30 calendar days after receipt. |
| Termination | Either party may terminate for convenience by giving 90 days written notice. |
| Automatic Renewal | The Agreement automatically renews for a further 24 months unless either party gives 90 days written notice before the current term ends. |
| Confidentiality | Both parties must protect the other party's confidential information for three years after the Agreement ends. |

---

## Appendix B — If the announced categories differ

If the organizers announce a mandatory category outside the four in Section 3, add it in
`rules.json` only. Reference decompositions:

**STD-REN-01 · Automatic Renewal** — `renewal_term_months` excess vs 12 · `notice_days_to_stop`
excess vs 30 · `reminder_days_before` shortfall vs 45.
Golden: C-001 HIGH (60-day notice, 2.0×) · C-005 MEDIUM (7-day notice fine, no reminder) ·
C-008 HIGH (24 months and 90 days, both >1.5×) · C-004 **NEI** (MI-01) · C-002 **NEI**.

**STD-IP-01 · Intellectual Property** — `customer_owns_custom_work` bool · `vendor_retains_pre_existing`
bool · `perpetual_licence_to_embedded_materials` bool.
Golden: C-002 HIGH (vendor owns, 6-month licence) · C-005 HIGH (vendor owns, licence dies
with the agreement) · C-007 LOW (matches standard).

**STD-LIAB-01 · Limitation of Liability** — `cap_basis_months` shortfall vs 12 ·
`carve_outs_present` bool · `symmetric` bool.
Golden: C-001 HIGH (1 month, ratio 0.08) · C-005 HIGH (unlimited customer liability,
asymmetric) · C-006 LOW · C-007 MEDIUM (12 months but no carve-outs) · C-008 **NEI** (MI-03).

---

*End of spec.*
