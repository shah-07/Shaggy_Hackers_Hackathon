# Cost

## The short version

**$0.0000 per query in the default configuration.** No embedding API, no model
in the decision path, no per-query compute on a server. The engine runs in the
browser tab that is already open.

## Measured

`node tools/benchmark.js --runs 20000` on the development machine
(Node v22, single thread, 192 distinct queries cycled):

| Stage | p50 | p95 | p99 | mean |
|---|---|---|---|---|
| route | 0.167 ms | 0.305 ms | 0.422 ms | 0.178 ms |
| retrieve | 0.048 ms | 0.080 ms | 0.212 ms | 0.053 ms |
| extract | 0.009 ms | 0.017 ms | 0.030 ms | 0.010 ms |
| evaluate | 0.003 ms | 0.009 ms | 0.015 ms | 0.004 ms |
| **total** | **0.236 ms** | **0.402 ms** | **0.529 ms** | **0.247 ms** |

Throughput: **~4,000 queries/sec on one thread**. Reproduce with
`npm run benchmark`.

## Per-query cost by mode

| Mode | Per query | Per 1,000 | At 1M/month |
|---|---|---|---|
| **Default — rules only** | $0.0000 | $0.00 | **$0.00** |
| With rephrasing, uncached | ~200 in + ~75 out tokens | see below | see below |
| With rephrasing, cached | — | — | see below |

The default row is not a rounding. There is no metered call anywhere in the
path: retrieval is lexical, the decision is a rule evaluation, and hosting is a
static file server.

### If the rephrasing layer is switched on

The layer only ever sees the computed reason string and the failing check
labels — never the contract. That is what fixes the token count so tightly.

Measured payloads (system prompt + reason + failing check labels, at ~4
characters per token):

| Result | Input | Output |
|---|---|---|
| C-001 Payment · MEDIUM, one failing check | ~100 tok | ~19 tok |
| C-002 Termination · HIGH, three failing checks | ~199 tok | ~74 tok |
| C-003 Data Protection · HIGH, five failing checks | ~305 tok | ~122 tok |

So **~200 in / ~75 out for a typical result**, and ~305 in for the worst case
in this corpus. The payload is bounded by the number of failing checks, not by
the size of the contract — which is the whole reason it stays this small.

Fill in your provider's rate and the arithmetic follows:

```
per_query = (200 / 1e6 × input_rate) + (75 / 1e6 × output_rate)
per_1k    = per_query × 1000
per_1m    = per_query × 1e6 × (1 − cache_hit_rate)
```

Worked example at $0.25 / $1.25 per million tokens:

| | Uncached | At a 70% cache hit rate |
|---|---|---|
| Per query | $0.000144 | $0.000043 |
| Per 1,000 | $0.14 | $0.04 |
| At 1M/month | $144 | $43 |

Even switched on, the rewrite is cosmetic. Turning it off changes the wording
of one paragraph and nothing else — no risk level moves.

### Caching

Rewrites are keyed on `(contract_id, category, risk_level)`. The same clause
reviewed twice costs nothing the second time. In a review workflow the same
contracts are opened repeatedly, so the hit rate climbs quickly; the live rate
is on the metrics panel next to `llm_rejections`, and it should be quoted from
there rather than assumed.

## Levers, stated plainly

1. **No embedding API.** BM25 with synonym expansion scores full marks on the
   test set at ~0.05 ms and zero cost. A dense index would add a network
   dependency and a per-query charge for no measurable gain on 30 clauses.
2. **No model in the decision path.** The expensive, unbounded, unpredictable
   component is not merely disabled — it has no route to the rule engine.
3. **Static hosting.** The browser does the work, so per-query server compute
   is zero. Scaling to more reviewers costs nothing but bandwidth on four small
   JSON files.
4. **Rewrite caching** on a key that repeats naturally in real use.
5. **The rejection guard is cheap insurance.** A discarded rewrite still costs
   its tokens, so a high `llm_rejections` count is a signal to change the model
   or the prompt — visible on the metrics panel rather than buried.

## Infrastructure

| Item | Default | Note |
|---|---|---|
| Compute | 1 container, ~80 MB RSS | Serves static files and SQLite |
| Database | SQLite file | No managed service |
| Egress | 4 JSON files (~30 KB total), cached | Per session, not per query |
| External APIs | none | This is the point |
