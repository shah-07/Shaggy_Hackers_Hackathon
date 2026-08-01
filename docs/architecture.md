# Architecture

## The shape of the system

Everything that decides anything runs in the browser. The backend serves files,
stores review actions, and — only if you switch it on — proxies a rephrasing
call so an API key never reaches the client.

```mermaid
flowchart TD
    subgraph Browser["Browser · static ES modules, no build step"]
        Data["data/*.json<br/>contracts · standards · rules · synonyms"]
        Router["Router<br/>contract · category · sub-aspect"]
        Retriever["Retriever<br/>BM25 + synonyms + category prior"]
        Extractor["Extractor<br/>declarative patterns → typed facts + spans"]
        Rules["Rule engine<br/>checks → risk level"]
        Result["Result object"]
        UI["Verdict + evidence UI"]
        Review["Human review action"]
        LLM["Rephrase<br/>off by default, guarded"]

        Data --> Router --> Retriever --> Extractor --> Rules --> Result
        Result --> UI --> Review
        Result -.optional.-> LLM -.validated text.-> UI
    end

    subgraph Backend["FastAPI · SQLite"]
        Session["/api/session"]
        Health["/health"]
        Metrics["/metrics"]
        Proxy["/api/rephrase"]
        Store[("review_actions<br/>append-only")]
        Session --- Store
    end

    Review -->|POST| Session
    Review -.->|backend unreachable| Local["localStorage queue<br/>replayed on reconnect"]
    LLM -.-> Proxy

    style Rules fill:#dfe4ea,stroke:#a32b2b,stroke-width:3px
    style LLM stroke-dasharray: 5 5
```

The red border is the point of the diagram: **only that box assigns a risk
level**, and no arrow reaches it from the language layer.

## The pipeline, stage by stage

```mermaid
sequenceDiagram
    participant U as Reviewer
    participant R as Router
    participant Rt as Retriever
    participant E as Extractor
    participant Ru as Rule engine
    participant V as Verdict UI

    U->>R: "What is the breach notification time in C-003?"
    R->>R: contract C-003 (explicit id)
    R->>R: category Data Protection (term overlap + sub-aspect phrase)
    R->>R: sub-aspect DP.C4 ("breach notification time")
    R->>Rt: {contract, category, query}
    Rt->>Rt: BM25 over the contract's clauses, ×2.0 category prior
    Rt->>Rt: declared-clause signal AND score floor must agree before NEI
    Rt->>E: five Data Protection clauses, ranked
    E->>E: run rules.json patterns → breach_notice_hours = 72 @ span [58,73]
    E->>Ru: typed facts + spans + source headings
    Ru->>Ru: DP.C4 excess: 72/48 = 1.5 → MEDIUM
    Ru->>Ru: clause risk = worst outcome across DP.C1–C6 → HIGH
    Ru->>V: result + evidence + checks + timings
    V->>U: HIGH, the five clauses verbatim, the standard, DP.C4 leading
    U->>V: Approve / Reject / Mark — appended to the audit trail
```

## Why the pieces are where they are

**The engine is client-side.** Contract text never crosses the network in the
default configuration. That is not a performance decision, it is the privacy
answer: there is no server to trust because there is no transmission.

**One engine, in JavaScript.** The Python tests drive the same modules through
`tools/run_engine.js` under Node. A parallel Python engine would be a second
behaviour to keep in step, and the two would eventually disagree on the one
thing that must never be ambiguous.

**Policy is data.** Thresholds, fact-extraction patterns, check definitions,
and the phrases quoted from each standard all live in `static/data/rules.json`.
Adding a fifth clause category is a JSON edit. The engine has no knowledge of
Payment or Confidentiality in its code.

**Absence needs two signals.** A clause is only declared missing when the
contract's own clause list has nothing in that category *and* no clause in the
contract scores above the retrieval floor against the category's vocabulary.
If those disagree, the result is flagged for the reviewer rather than resolved
automatically.

## Data flow of a single fact

```mermaid
flowchart LR
    Clause["'...within 72 hours after confirmation.'"]
    Pattern["rules.json<br/>re: within (\\d+) hours"]
    Fact["breach_notice_hours = 72<br/>span [58,73]<br/>source: Breach Notice"]
    Check["DP.C4 · excess vs 48<br/>ratio 1.5 → MEDIUM"]
    Evidence["Highlighted in the clause slab<br/>and in the standard slab"]

    Clause --> Pattern --> Fact --> Check --> Evidence
```

Every fact carries the character span it came from. That span is what the
evidence panel underlines, so the number on screen and the text it was read
from are the same thing, verifiably.

## Scaling

| Corpus size | Approach |
|---|---|
| Today (~30 clauses) | BM25 in the browser, ~0.3 ms per query |
| To ~10,000 clauses | Same engine, index built once and cached |
| Beyond that | Move the index server-side and go hybrid (lexical + dense). Retrieval and evaluation are already separate stages, so the engine interface does not change. |

Adding contracts is a JSON entry. Adding a clause category is a rule block.
Neither touches engine code.
