# Incremental BBS migration

The target is a Rust backend serving the Vite-built React frontend. API and MCP behavior move before the complete browser UI. Better Auth remains the identity service throughout the BBS migration; changing identity implementations is a later project.

## Current increment

Implemented an Axum/Tokio/SQLx service for all twelve corpus read methods: feed pagination/filtering, ranked search/snippets, article/content/AI, tags, KB cards/facets/entities, status and head metadata. An opt-in `Library` adapter delegates these reads from the existing REST and MCP presenters. Native Rust REST, Streamable HTTP MCP, audience-specific bearer validation and browser OAuth/session handling are now available in opt-in native mode. The browser UI is the Vite-built React SPA, served directly by Rust in the new web image. The Better Auth identity service, import/rederivation and bot continue on Node. Rust now implements the crawler and its transactional corpus writes, with a separate opt-in `work` command. The [Rust README](rust/README.md) covers running, enabling and reversing the increment.

Real-Postgres differential checks also cover native REST/MCP presenters, cookie interoperability, refresh concurrency, JWKS outages, login state consumption and the actual Better Auth issuer with fake GitHub. All ten tools and three resource templates are preserved. Some invalid REST parameter descriptions remain generic, while status and error codes match. These tests do not replace production load or deployment checks.

Real-Postgres differential checks cover all read methods, including Unicode snippets, cross-filtered facets, malformed AI arrays, orphaned entities and cursor interchange. Query counts retain the existing one/two-query bounds; representative query-plan review is still pending before cutover.

The existing TypeScript schema, Drizzle migration history and derivation version contracts remain authoritative. Rust reads and writes the same database using independent runtime SQL. Generated migration SQL is unchanged. The existing `bbs` image retains supervised hybrid serving and jobs for compatibility. A separate `bbs-web` image now makes Rust PID 1 and serves native REST/MCP/OAuth and the Vite-built SPA documents and assets directly. A coordinated infrastructure preparation job runs Node migrations/rederivation to completion before web startup. Node is no longer needed as a long-running process in the web container; worker deployment cutover, bot and central identity migration remain pending. Crawler fixture parity covers corpus writes, guard persistence, lock exclusion, shutdown and atomic rollback. Remaining writer cutover remain pending.

## Sequence and completion gates

| Stage                              | Work                                                                                                                 | Gate before replacing existing behavior                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — article slice (implemented)    | Feed/article/content/tags/AI reads; optional Node delegation                                                         | Unit tests, full existing suite, real-Postgres differential checks                                                                                    |
| 2 — read implementation complete   | Search/ranking/snippets, KB/facets/entities, status and head metadata; trgm only                                     | Differential checks over all `Library` methods, Unicode and ordering edge cases; query-count and representative query-plan review                     |
| 3 — native API and MCP implemented | Rust REST presenters, MCP Streamable HTTP, discovery, audience-specific OAuth validation, browser OAuth and sessions | Existing API/MCP contract tests against Rust, anonymous access, wrong-audience rejection, refresh hooks, browser login/logout and membership behavior |
| 5 — writers and integrations       | Import/derive/sanitization, migration ownership, crawler/AI jobs, locks, Feishu bot and durable delivery             | Fixture import parity, adversarial sanitizer tests, real-Postgres locking/retry tests, restart and backup/restore checks                              |
| 6 — deployment cutover             | Rust container, reverse-proxy routes, readiness, worker processes and rollback                                       | Representative corpus/load benchmarks, measured RSS/CPU/latency, deployment smoke tests, explicit compatible-schema rollback procedure                |

Each stage can ship smaller slices through the same adapter pattern. The database schema stays compatible until both implementations have been checked. Move migration ownership once, retaining the complete applied history; avoid independent Rust and Drizzle migration streams against the same database.

## Frontend direction

The browser UI is the React SPA in `web/`. An Askama article reader served direct article links until
2026-12-20. It was a second, separately styled page without the site's navigation or search, so it was
removed instead of being extended to the other pages. Rust still injects each document's title,
description and link-preview metadata and answers 404 for missing ones. Reading needs JavaScript.

## Resource evaluation

Do not infer resource savings from choosing Rust. The first increment adds a second process, and Node workers and authentication remain. Measure release builds against the current deployment using the same corpus and Postgres configuration: idle and loaded RSS, CPU, p50/p95 latency, concurrent reads, query counts and connection use. Account for the database, search indexes, Argon2 authentication service and crawler/AI workloads separately. Vite runs at build time; serving needs no frontend runtime.

## Deferred

The platform site and Better Auth migration are outside this work. Native BBS OAuth remains a consumer of the existing identity contract; implementing that client and resource-server behavior does not require replacing the identity provider. Rauthy evaluation and a custom Rust identity service can resume after BBS contracts and deployment are stable.
