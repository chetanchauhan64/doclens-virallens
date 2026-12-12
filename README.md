# DocLens

DocLens is a private workspace for asking questions about documents. Upload a text-based PDF or UTF-8 text file, select the sources to search, and check each answer against its cited passage. The source inspector shows the document version and the physical PDF page or text line range. When the evidence is incomplete, DocLens can give a partial answer or abstain.

Built for the ViralLens take-home with TypeScript, Next.js, Tailwind CSS, Express, PostgreSQL, and pgvector. DocLens implements its retrieval and citation pipeline directly with PostgreSQL, PDF.js, and provider APIs.

## Live Demo

[Live Application](https://doclens-virallens.vercel.app/) · [Watch Demo Video](https://doclens-virallens.vercel.app/demo) · 84 seconds

[![Watch the DocLens demo. The workspace preview shows the source library, a cited answer, and the research desk.](docs/workspace.png)](https://doclens-virallens.vercel.app/demo)

[Architecture and API](docs/architecture.md) · [Evaluation](docs/evaluation.md) · [Submission checklist](docs/submission-checklist.md)

## Quick start

You’ll need Git, Docker with Compose v2, and an API key from Google Gemini or OpenAI with quota for embeddings and text generation.

1. On a fresh checkout, copy the environment template.

   ```bash
   cp .env.example .env
   ```

   In PowerShell, use `Copy-Item .env.example .env`. If `.env` already exists, edit it in place. Set `POSTGRES_PASSWORD` to a strong alphanumeric password and configure one provider in the local file.

   | Provider | Set in `.env` | Default chat model | Default embedding model |
   | --- | --- | --- | --- |
   | Google Gemini | `AI_PROVIDER=gemini` and `GEMINI_API_KEY` | `gemini-3.1-flash-lite` | `gemini-embedding-2` |
   | OpenAI | `AI_PROVIDER=openai` and `OPENAI_API_KEY` | `gpt-4.1-mini` | `text-embedding-3-small` |

   Leave `CHAT_MODEL` and `EMBEDDING_MODEL` blank to use those defaults. DocLens can infer the provider when exactly one key is configured. The local `.env` is ignored by Git.

   With Gemini, optionally set `GEMINI_FALLBACK_CHAT_MODEL=gemini-3.5-flash-lite` to use it for the single retry of a transient generation or verification failure. Both models use the configured Gemini key.

2. Start the database, migrations, ingestion worker, API, and web app.

   ```bash
   docker compose up --build
   ```

3. Open [http://localhost:3000](http://localhost:3000) and create a local account. The API and database stay on the internal Compose network.

### Try a cited answer

Install Node.js 24 or later to generate the synthetic sample files.

```bash
npm ci
npm run fixtures
```

1. Upload `.generated/fixtures/equipment-rates.pdf` and wait for **Ready**.
2. Ask **What is the Atlas unit fee?** A verified live Gemini run answered **450 USD per month**, citing the table row and rental-period note on page 1.
3. Open the citation to inspect the excerpts, then save the answer to the research desk.
4. To test versioning, upload `policy-v1.pdf`, then use **Replace** with `policy-v2.pdf`. Ask about the notice period in a new chat after the replacement is ready.

## How it works

```mermaid
flowchart LR
  Browser -->|Same-origin requests| Web[Next.js]
  Web --> API[Express API]
  API --> DB[(PostgreSQL and pgvector)]
  Worker[Ingestion worker] --> DB
  Worker -->|Text embeddings| Provider[Gemini or OpenAI]
  API -->|Answer and evidence verification| Provider
```

- **Ingestion.** The API validates the upload and stores the original file with a durable job. A separate worker leases the job, extracts page-aware text with PDF.js, reconstructs regular table rows where possible, and embeds the chunks. It publishes the index only for the current document version and lease.
- **Retrieval and citations.** The API ranks the signed-in user’s selected, ready document versions using PostgreSQL full-text search and exact cosine similarity, combined with reciprocal rank fusion. It checks the model’s structured response for valid source IDs, exact quotes, and numeric literals. A second model pass checks whether the cited text supports the claims.
- **Replacement and deletion.** Replacement removes the prior version from search immediately and queues the new version under the same document ID. Deletion removes the stored file, chunks, and ingestion job from the live database. Either action, or a newly ready upload, advances the corpus revision and clears the owner’s chats and notes. Revision and lease checks prevent older requests and jobs from publishing stale content.
- **Session and storage boundaries.** Express checks ownership and the request origin. Passwords use Argon2id, and revocable session tokens are hashed at rest and carried in HttpOnly cookies. Private API responses use `Cache-Control: no-store`. Browser workspace state is held in memory.
- **Untrusted evidence.** The provider receives document text and filenames in a bounded data payload. Generation has no tools. The server validates structured answers, and React displays cited text as text. See the [threat model and residual risks](docs/security.md).

## Repository structure

| Path | Contents |
| --- | --- |
| `apps/web/` | Next.js workspace and same-origin API proxy |
| `apps/api/` | Express routes, access control, retrieval, and answer validation |
| `apps/worker/` | PDF and text parsing, chunking, and durable indexing |
| `packages/core/`, `packages/shared/` | Server-only database and AI adapters, plus shared request and response contracts |
| `db/migrations/` | PostgreSQL schema and ordered migrations |
| `tests/`, `scripts/` | Synthetic fixtures, regression suites, and evaluation |
| `docs/` | Architecture, security, decisions, evaluation, and submission materials |

## Privacy and limits

The configured provider receives extracted text for embedding and selected passages and questions for generation and verification. Use synthetic or nonconfidential files for the demo, and review the data terms for your provider and project tier. Deletion applies to the live application database. Downloaded copies, backups, WAL, and provider requests already dispatched have separate retention boundaries. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

- **Default limits.** 20 MiB per file, 200 PDF pages, approximately 50,000 extracted tokens, 25 documents, 100 MiB of originals per account, and three pending jobs per account.
- **Extraction.** DocLens supports text-based PDFs and UTF-8 text. PDF reading order and table reconstruction are heuristic. Complex tables and scanned pages can lose structure or require OCR. Mixed PDFs report omitted pages.
- **Grounding.** Quote and numeric checks catch some errors, and the verifier can still misinterpret valid evidence. Answers cover the passages retrieved for the current question.
- **Scale.** Exact vector search and storing originals in PostgreSQL keep indexing and deletion straightforward for small workspaces. Clearing chats and notes on a corpus change trades conversation continuity for simple, explicit deletion of derived content.
- **Scope.** OCR and DOCX would add separate extraction and evaluation paths. Shared workspaces would require a permissions model beyond individual ownership. Account recovery and email verification require an outbound identity workflow. The take-home focuses on private, evidence-grounded Q&A. [Engineering decisions](docs/decisions.md)

## Verification

Use Node.js 24 or later. The integration, browser, and evaluation commands reset their target database. Use a **disposable** PostgreSQL database named `doclens_test` or `doclens_test_*` and run database-backed suites sequentially if they share it.

```bash
npm ci
npm run lint
npm run typecheck
npm run test:unit

docker run --rm -d --name doclens-test-db -p 127.0.0.1:55462:5432 \
  -e POSTGRES_USER=doclens -e POSTGRES_PASSWORD=doclens-test \
  -e POSTGRES_DB=doclens_test pgvector/pgvector:0.8.2-pg17-bookworm

docker exec doclens-test-db pg_isready -U doclens -d doclens_test
```

Once PostgreSQL reports that it is accepting connections, run the database-backed checks.

```bash
export TEST_DATABASE_URL=postgresql://doclens:doclens-test@127.0.0.1:55462/doclens_test
npm run test:integration
npx playwright install chromium
npm run build -w @doclens/web
npm run test:e2e
npm run eval -- --fixture
```

In PowerShell, use `$env:TEST_DATABASE_URL` to set the connection string. To use a locally installed Chrome or Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its binary path. Browser tests run the production frontend against Express, PostgreSQL, and the worker using a deterministic test provider.

For live evaluation with the key in `.env`, keep `TEST_DATABASE_URL` pointed at the disposable database and run:

```bash
node --env-file=.env --import tsx scripts/evaluate.ts --live
```

| Check | Recorded result |
| --- | --- |
| Automated regression | 14 unit, 15 PostgreSQL integration, and 5 browser tests passed in the publication checkout. |
| Deterministic retrieval | All six cases met expectations. Evidence recall was 4/4 on answerable questions. |
| Live Gemini | The publication checks verified the Atlas table answer and its updated version, then verified deletion. Two unsupported-question probes returned a safe HTTP 503. The saved demo includes an earlier successful abstention. |
| Live OpenAI | The attempted run reached the provider and stopped at an embedding quota error. |

[Full results and limitations](docs/evaluation.md)

## Container images

After the quality checks pass on a push to `main`, GitHub Actions builds the existing Dockerfile targets and publishes them to GitHub Container Registry. The packages are linked to this repository.

| Image | Included services |
| --- | --- |
| `ghcr.io/chetanchauhan64/doclens-virallens-web` | Next.js web app |
| `ghcr.io/chetanchauhan64/doclens-virallens-services` | Express API, ingestion worker, and database migrations |

Each image has a `latest` tag and a tag for the full commit SHA. The services image defaults to the API command. The local Compose file shows the command overrides for the worker and migration job. Supply database and AI provider settings at runtime.

## Local operations

- **Restart and health.** Use `docker compose ps` to inspect service status. The running stack exposes readiness at [http://localhost:3000/api/health/ready](http://localhost:3000/api/health/ready). Reapply `docker compose up --build -d` after changing `.env` so Compose picks up the new settings. If you change `WEB_PORT`, make `APP_ORIGIN` match the browser origin exactly.
- **Switch providers.** Stop the API and worker before switching embedding models. An empty index can adopt the new model while preserving uploads and accounts. The migration refuses the change while vectors, ready documents, or active indexing exist. After the switch, use **Retry** for failed uploads you want to index with the new provider.
- **Check provider errors.** `AI_QUOTA` means the configured project has exhausted its allocation or has no usable quota. `AI_ACCESS` points to credentials or model access. Check the provider project and tier separately for embeddings and chat, then retry the failed upload or question.
- **Stop the stack.** `docker compose down` preserves the database volume. `docker compose down -v` deletes it and its contents.

## Project materials

| Resource | Contents |
| --- | --- |
| [PRD](PRD.md) and [submission checklist](docs/submission-checklist.md) | Take-home requirements, scope, and delivery status |
| [Architecture and API](docs/architecture.md) | Service responsibilities, request boundaries, and route reference |
| [Security](docs/security.md) and [engineering decisions](docs/decisions.md) | Controls, residual risks, and trade-offs |
| [AI usage](docs/ai-usage.md) and [engineering instructions](AGENTS.md) | Agent workflow, observed mistakes, fixes, and verification |
| [Recording notes](docs/demo.md) | Walkthrough details, source recording, and reproduction instructions |
