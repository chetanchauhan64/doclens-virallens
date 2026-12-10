# Architecture and invariants

```mermaid
flowchart LR
  Browser -->|Same-origin requests| Web[Next.js]
  Web --> API[Express]
  API --> DB[(PostgreSQL and pgvector)]
  Worker[Ingestion worker] --> DB
  Worker -->|Text chunks| AI[Configured AI provider]
  API -->|Questions and scoped passages| AI
```

## Request and publication order

1. The API hashes a 256-bit opaque session token and resolves its owner and expiration in PostgreSQL. Express is the only browser-facing authority for application data. Requests use an exact configured Origin for mutations. The Next.js web listener drops browser-supplied forwarding headers and forwards the socket-derived visitor address to the private Express service. Express uses that address only when `TRUST_WEB_CLIENT_IP=true`. Auth also limits by normalized email. Upload and chat limits key on authenticated identity.
2. An upload enforces signature, UTF-8, multipart and owner quotas before inserting bytes, document metadata and a job. The worker locks an owner row with `SKIP LOCKED`, locks the job, and claims a renewable lease. No SQL transaction stays open while calling an AI provider or parsing. Parsing limits include page count, text/item budgets, worker-thread heap and wall-clock time. PDF.js supplies text coordinates only. The application does not evaluate document scripts or follow embedded links.
3. Index publication checks the version and lease while holding the owner lock, inserts all staged chunks as a unit, increments the owner’s corpus revision, marks the version ready and purges prior chats and notes. Expired leases resume on worker restart. Replacement deletes dependent rows before incrementing the version to respect composite foreign keys. Deletion relies on composite foreign-key cascades. Both invalidate chats and notes in the same transaction.
4. Chat snapshots the owner and revision and resolves the selected ready document IDs. Lexical and vector search apply ownership, version, revision, and readiness predicates before ranking. Retrieval fuses the top 20 candidates from each branch, rejects weak vector-only matches (cosine similarity below 0.28), and selects up to eight chunks or 6,000 indexed tokens with limited repetition per document.
5. The generator and verifier receive delimited structured data without tools. The server checks claim schema, source IDs, exact quotes and numeric literals. A partial response names unsupported parts by quoting fragments of the current question, which the verifier checks against the evidence. Source offsets reconstruct the exact stored excerpt per message. A final owner-lock transaction checks the revision, chat and session, materializes citations from live chunks, and inserts both messages together. A stale request receives a 409. Workers similarly discard superseded results.
6. The browser polls the current revision, checks on focus and responds to cross-tab signals. It drops stale answers, citations, and notes immediately after learning of a newer revision. Requests already accepted by the provider and responses or downloads already received by a browser are outside application recall.

The API caps active chat requests per owner in-process. User writes are serialized by owner. Composite foreign keys prevent cross-owner references. The single API worker topology and private network are part of the local deployment design. Explicit SQL tenant predicates provide the access boundary. RLS is deferred.

Manual notes and saved answers are private to the owner and current corpus revision. A saved answer references an existing assistant message through a composite foreign key. It stores no duplicate answer or citation text. Deleting the chat cascades to saved answers. The same revision transaction removes both manual notes and saved answers when the corpus changes.

For a deployment behind a controlled reverse proxy, set `TRUSTED_EDGE_IPS` on the web service to the exact peer addresses and configure that proxy to overwrite `X-Real-IP`. The direct socket remains the default source. Keep Express inaccessible to public clients when enabling forwarded visitor IPs. With `TELEMETRY_ENABLED=true`, request logs include sanitized route templates, status, latency, error codes, and provider token counts for completed calls. Worker embedding usage is logged separately. Logs exclude prompt text, titles, file contents, credentials, emails, IPs, and raw upstream errors.

## API

Application routes have the `/api/v1` prefix through the browser proxy.

| Method | Path | Behavior |
|---|---|---|
| POST | `/auth/signup`, `/auth/login` | JSON `email` and `password`, then sets the session cookie |
| GET | `/auth/me` | Returns current owner and corpus revision |
| POST | `/auth/logout` | Revokes the session and clears the cookie |
| GET, POST | `/documents` | List library or upload multipart `file` |
| GET, PUT, DELETE | `/documents/:id` | Read, replace with multipart `file` and `expectedVersion`, or delete with `?expectedVersion=` |
| GET | `/documents/:id/file` | Private attachment with optional `?expectedVersion=` |
| POST | `/documents/:id/retry` | JSON `expectedVersion`, requeue failed current version |
| GET, POST | `/chats` | List or create with JSON `{}` |
| GET, DELETE | `/chats/:id` | Read or delete conversation |
| POST | `/chats/:id/messages` | JSON `question`, `corpusRevision` and optional nonempty `documentIds` |
| GET | `/sources/:chunkId` | Current, ready, owned chunk and metadata |
| GET, POST | `/notes` | List notes for the current revision or create an owned note |
| GET, PUT, DELETE | `/notes/:id` | Read or update a manual note, or delete a note with `?corpusRevision=` |
| POST | `/notes/pin` | Save a current owned assistant answer by message ID |

The API listens on `/health/live` and `/health/ready`. The web proxy exposes them at `/api/health/live` and `/api/health/ready`. Errors contain a safe code, message and request ID. A syntactically valid but foreign document, chat, source, or note ID returns the same 404 as a missing ID. Private payloads and provider error content are excluded from application logs.

## Provider switching

The API and worker use the same configured provider and 1,536-dimensional embedding profile. Gemini text indexing uses `gemini-embedding-2` with document and question-specific prefixes. Gemini generation requests structured JSON from the configured chat model. DocLens applies the same citation, evidence, and revision checks for either provider.

The migration locks the current embedding profile before switching an empty index. It rejects a switch while chunks, ready documents, or active indexing exist. The worker checks the profile before claiming work, and chat checks it before embedding a question. Uploaded originals and failed document states survive an empty-index switch.
