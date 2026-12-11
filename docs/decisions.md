# Engineering decisions

## Corpus-wide revision at publication

The decision I would defend is keeping the corpus revision in PostgreSQL and checking it at both retrieval and publication. Removing vectors alone leaves an in-flight worker or generation request free to write back stale output. Replacement and deletion update the revision and remove dependent data under the owner lock. Worker publication checks the current lease and version, and answer publication checks the current revision and session.

The implementation clears all of the owner’s chats and notes when the corpus changes. Per-answer dependency tracking could preserve more history, but would need precise lineage across retrieval, saved answers, summaries, and follow-ups. The coarse rule is visible in the workspace before the affected actions. [Architecture and invariants](architecture.md)

## Private data and durable work in PostgreSQL

Original bytes, chunks, job state, and embedding metadata live in the same database. That allows upload acknowledgement, retry, and deletion to use transactions and foreign keys. Storing capped files as `bytea` avoids coordinating a database with an object store. Larger workspaces would need to revisit database growth, queue throughput, and coordination for independent object storage.

## Hybrid retrieval with checked evidence

Exact cosine search keeps candidate scope straightforward at the workspace’s document limits. PostgreSQL full-text search recovers exact vocabulary, and reciprocal rank fusion combines the rankings. Approximate indexing would need an evaluation of recall with tenant, version, and selection filters. Model output is validated against the retrieved chunks and then checked for entailment. This adds latency and can produce conservative abstentions, but keeps unsupported output out of the normal publication path. [Evaluation](evaluation.md)

## Deliberate scope

The text-PDF and UTF-8 paths prioritize source-aligned citation and representative table tests. OCR, DOCX extraction, and inline PDF viewing would require additional parsing or viewer boundaries and separate evaluation. Shared workspaces and password recovery introduce distinct authorization and identity workflows. Compose provides the single-command delivery path with a durable local volume. A hosted deployment would add HTTPS, operational monitoring, backup and retention policies, and tenancy hardening.
