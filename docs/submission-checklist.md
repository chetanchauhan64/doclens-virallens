# ViralLens submission checklist

The original two-page brief was reviewed for this audit. The [PRD](../PRD.md) records the implementation plan and the test identifiers used below.

## Assignment coverage

| Requirement | Implementation and verification | Status |
| --- | --- | --- |
| TypeScript, Next.js, Tailwind CSS, and Express | Workspace manifests, Next.js App Router, Tailwind build, and separate Express API. Type checking and production build passed. | PASS |
| Build the RAG application from scratch | PDF.js extraction, application-owned chunking, PostgreSQL lexical and vector ranking, structured answer validation, and provider adapters. | PASS |
| Registration, authentication, private upload, and chat | A01–A02, I01, R01, and browser workflows cover signup, login, session revocation, upload, ready state, questions, and source inspection. | PASS |
| Accurate answers and citations | R01–R06 cover exact excerpts, invalid citations, source selection, conflicts, follow-ups, and abstention. Live Gemini checks are reported separately. | PASS |
| Document privacy | S01–S05 and the browser suite exercise two accounts, foreign IDs, tenant-scoped retrieval, origin checks, and escaped output. | PASS |
| Version management | V01–V04 cover current-version answers, failed replacement, duplicate handling, concurrency, and a superseded worker lease. | PASS |
| Long PDFs and tables | I02–I04 cover a fact on physical page 97, regular table rows and units, and unsupported or unreadable inputs. Merged tables and OCR remain limited. | PASS |
| Untrusted document content | S06–S07 cover useful evidence alongside injected instructions and a restricted request. No provider tools are enabled. | PASS |
| Application-level deletion | D01–D04 check live database rows, stale jobs and responses, and cross-tab updates. The retention boundaries are documented in [security](security.md). | PASS |
| Optional PRD improvements | The extractor reports skipped pages and potentially uncertain layouts. OCR, DOCX, and hosted deployment remain outside the implemented scope. | PARTIAL |

PASS records behavior verified on the available cases. The [evaluation report](evaluation.md) documents partial-answer and provider reliability limits.

## Five submission deliverables

| Deliverable | Evidence | Status |
| --- | --- | --- |
| Git repository with genuine history | The submission history integrates the remote’s initial commit and preserves the original development sequence. Filtering the private assignment PDF changes the affected commit IDs. The original repository and assignment remain private. | PASS |
| A way to run the app | [Quick start](../README.md#quick-start) documents one Compose command after environment setup. An isolated build exercised PostgreSQL, migrations, the API, worker, and frontend. | PASS |
| README | [README](../README.md), [architecture](architecture.md), [security](security.md), and [engineering decisions](decisions.md) explain running, design, trade-offs, exclusions, and risks. | PASS |
| AI setup and one observed mistake | [AGENTS.md](../AGENTS.md), [PRD.md](../PRD.md), and [AI usage](ai-usage.md) preserve the actual instructions and regression evidence. | PASS |
| Short demo and decision to defend | The [84-second recording](https://doclens-virallens.vercel.app/demo) uses live Gemini requests and synthetic files. It closes with the corpus revision decision. [Recording notes](demo.md) | PASS |
