# Security and privacy

DocLens processes uploaded documents within an authenticated workspace. Its primary risks are cross-account reads and writes, instructions embedded in documents, stale data after a corpus update, and exposure of credentials or document text to systems outside the application.

| Risk | Application control | Remaining boundary |
| --- | --- | --- |
| Cross-account access | Express derives the owner from a valid session. Document, file, chat, note, and chunk queries use that owner. Both retrieval branches scope candidates before ranking. Composite foreign keys guard dependent rows. | The deployment uses one private database and explicit SQL filters. Database row-level security is deferred. |
| Credential and session exposure | Passwords use Argon2id. The server stores a hash of each opaque session token, expires sessions, and revokes them on logout. Cookies are HttpOnly and SameSite=Lax. HTTPS origins require secure cookies. Native auth forms use POST, including before hydration. | Local Compose binds to loopback and uses HTTP. A hosted deployment needs TLS and private API and database networking. |
| Cross-origin requests and browser injection | The API checks the configured Origin for writes. The web listener drops browser-supplied forwarding headers. Private API responses use `Cache-Control: no-store`, document downloads are attachments, and React escapes rendered source content. | Configure specific trusted peers only when using a reverse proxy that overwrites visitor headers. Browser copies already received remain outside server control. |
| Untrusted uploads | The API checks file type, PDF signature or text encoding, size, and account limits. A bounded worker thread parses PDF text without evaluating document actions. | Layout reconstruction is heuristic. Unfamiliar PDF producers and complex tables require reviewer checks. |
| Prompt injection and misleading answers | The generator and verifier receive untrusted evidence as structured data with no tools or secrets in context. Claim shape, source IDs, quote spans, and numeric literals are validated. Restricted requests can abstain without calling the provider. | The verifier can still accept a misleading interpretation, and retrieved passages can miss contrary evidence. Inspect material claims in the source. |
| Stale content after replace or delete | Current version, owner, corpus revision, and worker lease are checked before publication. Replacement and deletion remove dependent data and invalidate chats and notes atomically. | Requests already sent to the provider, downloads, database WAL and backups, and infrastructure retention have separate lifecycles. |

## Provider and secret handling

Compose supplies Gemini or OpenAI keys to server-side services from the ignored local `.env`. The browser-facing web service receives neither provider keys nor database credentials. The application sends extracted text for embeddings and selected passages, recent user questions, and the current question for generation and verification. Requests already sent follow the provider project’s data settings and terms. Use synthetic or nonconfidential documents for demos. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)

The database stores current original files and searchable chunks. A successful application deletion removes the document, current bytes, chunks and vectors, ingestion job, and derived chats and notes from that database. Retention of backups and provider data is managed outside DocLens. [Lifecycle details](architecture.md)

The integration suite exercises two independent accounts, guessed IDs, injected document instructions, and stale worker and generation races. The browser suite checks same-origin header handling and credential URLs with JavaScript disabled. [Verification results](evaluation.md)
