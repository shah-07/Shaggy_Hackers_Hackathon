Contract Review Assistant

Overview

This application is a contract review assistant designed to show its work. It reads a contract clause, compares it against a company-approved standard, assigns a risk level using deterministic rules, and displays the exact evidence for its decision. When a clause is missing entirely, it explicitly states that fact instead of guessing. A human reviewer always makes the final call.

The core principle behind this system is that no language model makes decisions. Risk is calculated purely by a rule engine reading facts extracted via standard text patterns. A language model is completely optional, disabled by default, and limited to a single task: rephrasing an already calculated sentence. Even then, its output is verified token by token before display.

Getting Started

Running the application locally requires cloning the repository and launching it through Docker Compose. Once running, open the local server address in any browser. No API keys, external services, or active internet connections are required. If running without Docker, install the Python dependencies and launch the server directly. Node.js is only necessary for running tests and performance benchmarks.

The application starts blank. Users can upload a contract or paste its text directly. The sample contracts provided with the project can be dragged in as plain text files.

What You Can Do

Users can drop standard sample contracts to ask specific questions about payment schedules, breach notification timelines, or ending an agreement. The system will route to the relevant category and highlight differing phrases. If a contract lacks a termination clause, the system reports insufficient information with zero fabricated numbers. Questions about supported categories with no specific question selected will review all supported categories at once. Dropping any custom contract automatically splits clauses by headings and categorizes them right in the browser.

The core processing engine runs directly inside the browser, meaning contract text never leaves your device in the default setup. History rows can be cleared individually or wiped entirely from local storage and the database.

Architecture and Scope

The system processes text by taking uploaded content through a router, a retriever using BM25 and synonym matching, an extractor for facts, and a rule engine that checks requirements to produce a risk verdict with timing evidence. The result is then presented in the interface for human review.

The backend uses FastAPI and SQLite to store session metrics and review history. If the server goes offline, local actions are safely queued in the browser until connectivity returns.

Four primary clause categories are fully scored: Payment, Termination, Data Protection, and Confidentiality. Three additional categories are recognized but intentionally not scored: Automatic Renewal, Intellectual Property, and Limitation of Liability. Querying an unsupported category brings up the text and standard for reference without generating a risk level.

How Decisions Are Made

First, the system routes the request by matching contract parameters or inferring the category from the question using synonym dictionary matches. Sub-aspect phrases target specific checks directly.

Second, the system retrieves relevant clauses using standard search algorithms scored against category terms.

Third, declarative patterns extract structured facts along with their exact character positions. Missing details default to empty values rather than assumptions.

Fourth, each check compares an extracted fact against a defined requirement to assign a rating of pass, medium, high, or not addressed. Clause risk reflects the worst outcome among its checks.

All thresholds live in a central JSON configuration file rather than hardcoded logic. Shortfalls or excesses compared to required ratios dictate whether a result passes or triggers a medium or high risk rating.

Preventing Made-Up Answers

The system prevents hallucinated responses through four strict layers:

No language model exists in the core decision path.

Missing facts yield a coverage note instead of a risk finding.

Absent clauses explicitly trigger an incomplete information response confirmed by two independent checks.

Optional rephrasing outputs are validated token by token, instantly discarding rewrites that invent numbers, alter IDs, or add extra commentary.

Interface Design

The user interface is a single-page dashboard featuring a dropzone, paste box, optional question field, and primary analysis button. Results appear across tabs for the verdict, evidence, findings, and review status, accompanied by a session history panel.

The contract clause and approved standard sit side by side as verbatim text panels with differences underlined. Typography is used meaningfully: serif text indicates original material quoted directly from documents, while sans-serif text represents system-generated content. Risk ratings are communicated using clear labels, explicit symbols, and accessible color schemes.

Observability and Performance

Every analysis carries a trace ID and stage breakdown. Metrics record query counts, processing latency, incomplete information rates, reviewer actions, and rephrase acceptance rates. The execution process operates at extremely high speeds, capable of handling thousands of queries per second locally at zero operational cost.

Resilience

Reviewer actions save locally first and then sync to the backend. If the backend is unavailable, the user interface indicates offline status while queuing changes. Once reconnected, queued items replay cleanly. The audit log is append-only, ensuring historical changes are recorded accurately without accidental overwrites.