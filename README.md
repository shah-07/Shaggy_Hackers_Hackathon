# Contract Review Assistant

A small, safe AI-assisted system that helps a human reviewer check contract clauses against company-approved standards, flag risk, and show evidence for every result.

Built for the Intra IUB Hackathon — Final Round (4-hour build).

## Overview

Companies rely on contracts for hiring, procurement, vendor relationships, and partnerships. Reading them carefully takes time, and important risks are easy to miss. This system reads a contract, finds the clauses that matter, compares them against approved company standards, and shows a risk level with supporting evidence — but it never makes the final call. A human reviewer always does.

## Core safety principles

These are non-negotiable and shape every design decision in this project:

- The system is an assistant, not a decision-maker. A human reviewer always makes the final call.
- No invented clauses, standards, or legal reasoning. If the required text isn't in the dataset, the system says so.
- Every risk result must be shown with its evidence — the exact contract clause and the exact standard it was compared against.
- The system never gives legal advice.
- Uncertain or incomplete results are marked clearly as **Not Enough Information**, never guessed.

## Scope

This build supports **4 of the 7 possible clause categories**:

- Payment
- Termination
- Data Protection
- Confidentiality

(Automatic Renewal, Intellectual Property, and Limitation of Liability are out of scope for this build.)

## Risk levels

| Label | Meaning |
|---|---|
| Low Risk | Clause matches the standard or offers equal/better protection |
| Medium Risk | Clause differs from the standard; limited or negotiable issue |
| High Risk | Clause clearly conflicts with the standard or creates major risk |
| Not Enough Information | Required clause or supporting data is missing — the system does not guess |

## How it works

1. **Select** a contract and a clause category
2. **Retrieve** the relevant clause and the matching company standard (direct lookup, not open-ended search)
3. **Check** whether the clause is actually present — if not, stop and return "Not Enough Information"
4. **Compare** the clause against the standard using rule-based logic (day counts, percentages, notice periods, yes/no conditions) — this is deterministic, not model-generated, which is how the system avoids hallucinating a risk decision
5. **Classify** the risk level from the comparison result
6. **Assemble evidence** — the exact clause text, the exact standard text and ID, and a short reason grounded only in that text
7. **Display** the result to the reviewer
8. **Human review** — Approve, Reject, Mark for review, or Add feedback

An LLM, if used at all, is restricted to rephrasing an already-computed rule-based result into readable language — it never decides the risk level itself.

## Dataset

Provided by the organizers, all standards belong to **Northstar Solutions Ltd.**:

- 8 sample contract excerpts (`C-001`–`C-008`)
- 7 approved clause standards (`STD-PAY-01`, `STD-TERM-01`, `STD-DP-01`, `STD-CONF-01`, `STD-REN-01`, `STD-IP-01`, `STD-LIAB-01`) — this build uses `STD-PAY-01`, `STD-TERM-01`, `STD-DP-01`, `STD-CONF-01`
- 12 public test questions (`PQ-01`–`PQ-12`) — 6 fall within this build's scope: PQ-02, PQ-04, PQ-05, PQ-06, PQ-10, PQ-11
- 3 official missing-information cases (`MI-01`–`MI-03`) — only MI-02 (C-007, termination) falls within scope; additional in-scope missing-clause cases were verified manually (e.g. C-003 has no payment clause, C-001 has no data protection clause)

No real confidential information is included in the dataset.

## Tech stack

- Static front end (HTML/CSS/JS) — dataset embedded as JSON, all comparison logic runs client-side
- No backend required for the core system
- Optional: a thin backend only if an LLM phrasing layer is added, to keep any API key server-side

## Getting started

```bash
git clone <repo-url>
cd contract-review-assistant
# open index.html in a browser, or serve locally:
npx serve .
```

No build step or API key is required to run the core rule-based system.

## Project structure

```
contract-review-assistant/
├── index.html
├── css/
│   └── styles.css
├── js/
│   ├── data.js          # loads contracts + standards
│   ├── retrieval.js      # clause + standard lookup
│   ├── compare.js         # rule-based comparison logic
│   ├── risk.js            # risk classification
│   ├── evidence.js         # evidence + reason assembly
│   └── review.js           # human review state (approve/reject/mark/feedback)
├── data/
│   ├── contracts.json
│   └── standards.json
└── README.md
```

## What this system does not do

- Give legal advice or make a final decision
- Process scanned documents or perform OCR
- Handle clause categories outside Payment, Termination, Data Protection, and Confidentiality
- Guarantee a decision-making LLM never hallucinates — mitigated by keeping the risk decision fully rule-based instead of model-generated
- Include production-grade auth, CI/CD, monitoring, or scaling infrastructure

## Presentation notes

Talking points to cover during judging:

- How clause and standard retrieval works
- How the comparison logic works
- How the system prevents made-up answers (rule-based decisions, evidence-first output)
- How it could scale to more contracts and categories
- How private contract data could be protected in a real deployment
- What would be improved with more time
