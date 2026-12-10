# Evaluation

Fixture measurements were recorded on December 10, 2026. PostgreSQL 18 with pgvector 0.8.2 on an isolated local instance. The container startup check used PostgreSQL 17 with pgvector 0.8.2. Browser checks used Chromium against the production Next.js build. The checked-in lockfile pins the tooling.

## Measured results with deterministic AI

The independent fixtures in `scripts/evaluate.ts` use a simple feature-hashing embedder and scripted response adapter to exercise retrieval, publication and citation validation. The following are actual outputs from `npm run eval -- --fixture` on a disposable database.

| Question | Expected | Retrieved, in order | Observed | Result | Time |
|---|---|---|---|---|---:|
| When do North annex night inspections begin? | 9:15 pm on Tuesdays, `quarry.pdf` p. 2 | Quarry p. 2, quarry p. 1 | “Night inspections begin at 9:15 pm on Tuesdays.” Citation p. 2, exact sentence. | Pass | 278 ms |
| What is the fare to West island? | 64 EUR, `ferry.pdf` p. 1 | Ferry p. 1 | “The West island fare is 64 EUR.” Citation p. 1, contiguous table header and rows. | Pass | 39 ms |
| Who is the director of the ferry company? | Abstain | Ferry p. 1, quarry p. 1 | Insufficient evidence, with no claims or citations. | Pass | 23 ms |

Evidence recall@8 was 2/2 on known-answer questions. The two published fixture claims were manually checked against their excerpts and both were supported. Both citations had exact stored passages and physical page numbers. The one unsupported question abstained. Question latency was 39 ms p50 and 278 ms p95, using nearest rank on three local requests. This sample exercises the wiring and cannot estimate model quality or production latency.

The separate 100-page archival PDF was 33,602 bytes and yielded 1,199 indexed tokens over 100 pages. Parsing took 1,274 ms in the verbose unit test. The late fact was found on physical page 97. Table tests covered regularly spaced rows, distinct columns, repeated context and units. The parser can flag uncertain reading order. It does not reliably reconstruct merged cells, tables spread across pages, floating footnotes or visually rendered charts. Blank, image-only and password-protected PDF fixtures are rejected, and mixed text/blank files identify omitted pages.

## Regression checks

| Area | Evidence |
|---|---|
| Contracts, parser and grounding | 7 unit tests on request validation, long and complex inputs, line metadata, citation validation and supported numbers. |
| Auth, data and publication | 11 integration tests with real PostgreSQL/pgvector cover A01–A02, I01–I05, R01–R06, S01–S07, V01–V04 and D01–D03 across the unit and integration suites. Forced delayed jobs and generation requests verify no stale publication. Deletion checks actual row counts. |
| Browser | 2 Playwright tests exercise signup, citations, source inspection, replacement, cross-tab invalidation, foreign chat IDs, mobile drawers, Escape and focus, XSS-safe rendering, logout and refresh (E01–E02, D04). |
| Startup | From a fresh Git clone, Compose built the web, API, worker and migrator and initialized a new PostgreSQL 17 volume. Readiness, production CSP, signup and private library requests passed through the published web port. The Node 24 worker container extracted the Atlas table row with its units and page metadata. |

## Live model evaluation

Pending a project API key. Production defaults are `gpt-4.1-mini` and `text-embedding-3-small` with 1,536 dimensions. The API documentation confirms the configured chat model supports structured outputs. Project-specific access, real-model prompt-injection resistance, real retrieval recall, provider latency and table answer quality remain unmeasured. [OpenAI model documentation](https://developers.openai.com/api/docs/models/gpt-4.1-mini)

Run `npm run eval -- --live` after configuring the key and an isolated test database. Review each answer and quote manually. The runner prints an exact-text check for repeatability, so a correctly paraphrased live answer can require manual review.
