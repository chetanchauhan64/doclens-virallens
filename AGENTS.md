# AGENTS.md — DocLens / ViralLens take-home

## Mission and authority
Build the actual working application described in `PRD.md` for the ViralLens 48-hour take-home. Read the entire PRD before changing code. The assignment PDF, if present, is the source of truth; PRD is the agreed implementation plan. Mandatory stack: TypeScript throughout, Next.js + Tailwind frontend, separate Express backend, custom RAG. Do not use a ready-made chat-with-documents app, mock product, or managed file-search shortcut. AI assistance is explicitly allowed. If a PRD detail is impractical, document the change and reasoning; do not silently weaken a security or correctness gate.

## Operating rules
- Inspect the repository, existing Git history, toolchain and environment before scaffolding. Do not overwrite unrelated work. If empty, scaffold npm workspaces, strict TypeScript, Compose and migrations.
- Implement in small end-to-end slices following PRD section 10. Prefer P0 functionality and tests before P1 or polish. Do not stop after generating a plan or frontend mockup.
- Use real implementations, not TODO-only code, placeholder endpoints, fabricated citations or fake AI responses. Fake provider is restricted to tests and explicitly labeled test mode.
- Verify package/SDK compatibility and actual model configuration. Pin dependencies, commit lockfile, use environment variables. Do not install unrelated packages, rewrite existing architecture without reason, or introduce Python services.
- Never ask the user to paste secrets into chat or commit them. Provide `.env.example`; if real AI credentials are unavailable, finish code/tests with a fake adapter and clearly report that live evaluation is pending.
- No production deployment, paid service purchase, force push, destructive Git command, or secret disclosure without explicit authorization. Keep test DB isolated; never run destructive tests on real data.

## Non-negotiable invariants
1. Every private operation is authenticated. Derive owner identity from validated server session. Scope SQL retrieval and source lookup to owner, ready status and current version before ranking, not after. Test user A/B isolation and guessed IDs.
2. Every answer claim is evidence-bound and has validated citations. Page/line locators come from parsed DB metadata; exact quote must exist in retrieved chunk. If evidence is weak, conflicting or absent, qualify or abstain. Never fabricate citations. Previous assistant answers are not evidence.
3. Document content and model output are untrusted. No document-driven commands, tools, SQL, network fetching or system prompt overrides. Escape UI rendering, avoid raw HTML, don't expose secrets. Test malicious PDFs containing useful facts alongside injected instructions.
4. Replacement/deletion must atomically remove old searchable data and derived chat history. Bump corpus revision and reject stale work. Use worker leases, owner-first lock order and version checks; no late resurrection after deletion. Old version is not queried while replacement is processing or failed.
5. No privacy overclaims: disclose external embedding/generation provider, provider retention, database backups/WAL and in-flight request limitations. No raw content in logs; no private data in browser persistent caches.
6. Validate file sizes, signatures, page/token limits, safe parsing and quotas. Preserve page mapping and table headers/rows. Never silently truncate or treat empty scans as searchable text. Report unsupported formats/partial extraction.

## Implementation sequence
1. Workspace, Docker Compose, migrations, health, app shell and shared typed contracts.
2. Auth/session, tenant-scoped repositories and access-control tests.
3. Private upload, status, durable worker, page-aware parser, table chunks, embeddings, error/retry path.
4. Hybrid retrieval, structured generation/validation, abstention, chat and source inspector.
5. Replace/delete, atomic revision invalidation, race conditions, adversarial security tests.
6. Responsive polish, real-model evaluation when credentials available, clean clone startup verification.
7. README, actual AI usage record, genuine Git commits, demo instructions and final review.

## Verification and handoff
- Implement runnable scripts (lint, typecheck, unit/integration/e2e/eval) and document exact commands. Run each relevant check after changes; fix failures, report any unexecuted tests and why. Use disposable pgvector DB for integration tests; no destructive operation on production.
- Use deterministic synthetic fixture generation; test long PDFs, numeric tables, conflicts, unsupported questions, foreign canaries, malicious document instructions and in-flight lifecycle races. Report actual outputs, not invented quality scores.
- Update `docs/evaluation.md` with measured results and limitations. Update `docs/ai-usage.md` with the prompts actually used and at least one genuine AI mistake found through inspection/testing, fix and regression evidence. Do not invent a mistake or falsify commit history.
- Keep `README.md` usable by an evaluator from a clean clone: configuration, one startup command, architecture, trade-offs, why exclusions were made, biggest risks and actual test results. Include optional deployment only if it has been verified.
- End with a concise report of implemented features, files changed, commands actually run/results, remaining blockers and precise human actions (credentials, recording video, submitting repo). Do not assert that deployment, live evaluation or demo video happened unless it did.
