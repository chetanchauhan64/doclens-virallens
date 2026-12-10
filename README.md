# DocLens

DocLens is a private document workspace built for the ViralLens take-home. Upload a text-based PDF or UTF-8 TXT file, ask a question, and open the citation to verify the exact extracted passage, document version, and physical page or line range. The research desk offers source-grounded prompts and private notes. DocLens identifies unsupported portions of a question and abstains when the available evidence is insufficient.

## Run the application

Install Git and Docker with Compose v2. You need a Google Gemini or OpenAI project with quota for embeddings and generation. The workspace names the configured provider before you upload a document.

```bash
cp .env.example .env
```

Use `Copy-Item .env.example .env` in PowerShell. If you already have a local `.env`, edit it in place. Set `POSTGRES_PASSWORD` to a strong alphanumeric password and choose a provider.

| Provider | Environment | Default models |
|---|---|---|
| Google Gemini | `AI_PROVIDER=gemini` and `GEMINI_API_KEY` | `gemini-3.1-flash-lite` and `gemini-embedding-2` |
| OpenAI | `AI_PROVIDER=openai` and `OPENAI_API_KEY` | `gpt-4.1-mini` and `text-embedding-3-small` |

Leave `CHAT_MODEL` and `EMBEDDING_MODEL` blank to use the selected provider’s defaults. With one provider key configured, DocLens can infer the provider. Leave the database name and origin defaults for local operation. After configuration, one command starts the database, migrator, ingestion worker, API, and frontend.

```bash
docker compose up --build
```

Open [DocLens on localhost](http://localhost:3000). The API and database stay on the internal Compose network. The web port binds to the host loopback interface. If you change `WEB_PORT`, set `APP_ORIGIN` to the matching browser origin. A hosted deployment requires HTTPS, `COOKIE_SECURE=true`, access controls around the infrastructure, and a persistent database and backup policy. The Docker volume survives ordinary shutdown. `docker compose down -v` deletes the volume and its contents.

Generate sample files with `npm ci` and `npm run fixtures` on Node 24 or later. Try asking “What is the Atlas unit fee?” after uploading `.generated/fixtures/equipment-rates.pdf`. Upload `policy-v1.pdf`, ask for the notice period, and use the file’s **Replace** action to upload `policy-v2.pdf`. After processing, a new chat will cite the updated version.

## Architecture and trust boundaries

- **Web and API** use Next.js, React, Tailwind and a separate Express service. The web server forwards requests and cookies to Express over a same-origin browser route and derives the visitor IP from the connection. Auth throttles by visitor IP and normalized email. Passwords use Argon2id and session tokens are random, hashed at rest, revocable, and delivered in HttpOnly cookies. Mutations require the configured Origin. User identity comes from the validated session, and database relations and queries enforce ownership.
- **Indexing** uses PostgreSQL and pgvector. Uploads store original bytes and a durable job together. A separate TypeScript worker leases jobs, isolates PDF.js text extraction in a terminable worker thread, groups reconstructable tables with their headers, and batches embeddings. It publishes the entire index under the current lease and document version.
- **Retrieval and answers** use exact cosine similarity and PostgreSQL full-text search with reciprocal rank fusion. Both rankings start from the owner’s selected, ready, current-version chunks. Only a bounded evidence set and relevant recent user questions go to the generator. No document action or model tool can issue API calls. Structured validation checks the cited span and numeric values, and a second bounded model pass checks whether claims follow from the cited text. Unsupported output is repaired once or discarded. The server derives citations from current database metadata.
- **Replacement and deletion** use owner-first transactions. Replacing a document removes the previous live bytes, chunks, and jobs immediately, then queues the new version under the same ID. A failed replacement remains failed. Deletion cascades through the file, chunks/vectors, and job. A replacement, deletion, or newly ready upload bumps the corpus revision and clears that owner’s chats and notes. In-progress jobs and answers must still pass a revision or lease check before publication. The workspace also checks revisions across tabs and after refocus.

More detail and API contracts are in [the architecture notes](docs/architecture.md).

## Privacy, trade-offs, and limits

The configured API processes extracted text chunks for embeddings and selected passages and questions for generation and verification. Generation is stateless. OpenAI requests set `store: false`. Google’s data handling varies by the Gemini service terms and project billing status. Provider retention depends on project settings and endpoints. Deletion removes live application data, including derived chat data and saved answers. Already downloaded files, database WAL/MVCC and backups, and already dispatched provider requests have separate retention and erasure boundaries. The browser holds workspace state in memory and private responses use `Cache-Control: no-store`. Use synthetic or nonconfidential content in this take-home. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

- PDF reconstruction is heuristic. Simple numeric tables preserve row alignment and units. Complex layouts, charts, and scanned pages can require OCR or a different extraction strategy. Mixed text and scanned files report omitted pages. OCR, DOCX upload, and PDF inline preview were deferred to keep the extraction and download paths small and auditable.
- The verifier can still misread or over-trust a real passage. Similarity is a retrieval filter, and a verbatim quote alone cannot prove entailment. The answer flow favors abstention, including when evidence uses numbers or units the server cannot validate. Long-document summaries cover retrieved passages.
- Exact vector search and transactional file storage simplify isolation and deletion at this scale. The design targets small private workspaces. Per-message lineage would let future versions preserve more chat history. PostgreSQL RLS, horizontal rate-limit coordination, and independent worker resource isolation would be additional production safeguards.
- Local limits are 20 MiB per file, 200 PDF pages, approximately 50,000 extracted tokens, 25 documents, 100 MiB originals per account, and three pending jobs per account. Notes are scoped to one corpus revision. Saved answers link to an existing chat message, and deleting the chat also removes its saved answers. Browser passwords have no recovery or email verification. Sharing, teams, billing, cloud integrations, and public deployment are outside this assignment.

## Verify locally

Use Node 24+, npm, Docker, and an **empty disposable** PostgreSQL database named `doclens_test` or `doclens_test_*`. Integration, E2E and evaluation reset their target test database. Run them sequentially if they share a database.

```bash
npm ci
npm run lint
npm run typecheck
npm run test:unit

docker run --rm -d --name doclens-test-db -p 127.0.0.1:55462:5432 \
  -e POSTGRES_USER=doclens -e POSTGRES_PASSWORD=doclens-test \
  -e POSTGRES_DB=doclens_test pgvector/pgvector:0.8.2-pg17-bookworm
export TEST_DATABASE_URL=postgresql://doclens:doclens-test@127.0.0.1:55462/doclens_test
npm run test:integration
npx playwright install chromium
npm run build -w @doclens/web
npm run test:e2e
npm run eval -- --fixture
```

In PowerShell, put the Docker command on one line and set `$env:TEST_DATABASE_URL` with the same connection string. If you already have Chromium or Chrome, `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can point to the browser binary. The browser suite runs the production Next.js build with a test-only deterministic adapter against real Express, PostgreSQL and worker code. To verify your API project and measure real model behavior, run `node --env-file=.env --import tsx scripts/evaluate.ts --live` using the disposable database. Use `docker compose run --rm migrate` for explicit Compose migrations or `DATABASE_URL=… npm run migrate` on the host. Stop the API and worker before switching embedding models. An empty index can switch profiles while preserving its users and uploaded files. Retry any failed uploads you want to send to the new provider. If vectors or active indexing exist, the migrator refuses the change and preserves the existing data.

The production build, disposable PostgreSQL tests, desktop/mobile browser flows, and one-command Compose startup were exercised. Live evaluation outcomes are recorded separately from the deterministic fixture results. See [evaluation results](docs/evaluation.md) for counts, fixture metrics, and limitations.

## Submission

- [Assignment brief](docs/assignment.pdf), [PRD](PRD.md), and [engineering instructions](AGENTS.md)
- [AI usage and fixes](docs/ai-usage.md)
- [Demo walkthrough and reproduction](docs/demo.md)
- [Workspace preview](docs/workspace.png)
