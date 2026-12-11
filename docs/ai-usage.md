# AI usage

Codex implemented and tested this take-home using the privately supplied assignment brief and the repository’s [AGENTS.md](../AGENTS.md) and [PRD.md](../PRD.md). The coding prompt supplied by the user included the following excerpts.

> Build the complete working application according to the specifications. Follow the mandatory technology stack and implementation phases defined in the PRD.
>
> Prioritize correctness, document privacy, grounded RAG responses, accurate citations, prompt injection protection, version management and permanent application-level deletion.
>
> Do not just generate a plan or UI prototype. Implement the actual frontend, backend, database, ingestion pipeline, retrieval system, authentication and tests.
>
> Work incrementally, run tests after each major feature, fix discovered errors and maintain meaningful Git commits.
>
> Create all required environment configuration, Docker Compose services, documentation and submission materials.
>
> Record genuine AI mistakes and their fixes in docs/ai-usage.md.

The actual runtime model prompts are the generator and verifier strings in [grounding.ts](../apps/api/src/services/grounding.ts). The test adapter makes no model requests. Browser recordings from the test environment carry an explicit fixture-mode label.

## Mistakes caught during implementation

| Mistake | How it was caught | Correction and regression evidence |
|---|---|---|
| Codex initially selected a test-runner release with known vulnerabilities. | `npm audit` flagged two issues, including a critical issue in the test runner. | Updated the exact Vitest pin to 5.1.2, regenerated the lockfile, and reran the audit and suites. The install audit reported zero known vulnerabilities. |
| Codex assigned the PDF worker a 180 MiB old-generation heap limit, below what the current PDF.js build needed to start. The small table PDF also failed. | The 100-page, table, and invalid-file tests returned `INDEXING_FAILED`. A standalone worker run on the synthetic table exposed `ERR_WORKER_OUT_OF_MEMORY`. | Raised the bounded old-generation ceiling to 384 MiB while retaining the time, byte, item and token budgets. The parser tests then passed, including the table and physical page 97. |
| The generated Playwright selectors treated answer text and its inline button label as one exact string. The first run timed out despite valid answers appearing in the accessibility snapshots. | Playwright traces showed both the exact answer and the neighboring citation button on both viewport sizes. The next run also flagged an ambiguous delete selector and an unawaited viewport-width assertion. | Exposed the claim text in its own inline element, used exact button matching for delete, and awaited the viewport measurement. Desktop and mobile passed after the fixes. |
| The workspace briefly kept a replaced version in its local list while a pre-mutation poll was still outstanding. | The first recorded walkthrough attempted to ask against the just-replaced file while the library still displayed the previous ready version. | The browser now applies the returned queued version immediately and drops poll responses started before the mutation. The browser test and recorded walkthrough assert version 2 and readiness before checking the new answer. |

## Follow-up implementation

The user asked to finish the remaining PRD work, run the evaluation with the local OpenAI key, and align the workspace with the supplied screenshot. The implementation carried over the three-pane source, chat, and research workflow using original DocLens styling. The reference supplied no application data.

The original adapter treated every OpenAI 429 as retryable. When the synthetic live run failed at ingestion, a direct provider check identified a quota response. The adapter now classifies quota and access errors separately and leaves quota jobs in a visible failed state. The provider unit test distinguishes quota exhaustion from transient throttling, and the live evaluator produced the sanitized `AI_QUOTA` result.

## Gemini follow-up

The user replaced the provider key with a Gemini key. The integration retained the existing local document index and citation verifier. The first Gemini adapter draft sent `autoTruncate` in each batch item. The live adapter rejected the synthetic batch, while a probe using the documented request fields returned two 1,536-dimensional vectors. The implementation now omits the extra field, imposes a conservative input byte limit, and verifies the returned vector dimensions and batch count.

## Final audit

The final user brief directed Codex to compare the working app with the original assignment, verify the six user concerns, preserve the genuine Git history, and publish only after the release checks passed. The user reported manually checking the existing application. Codex reproduced an issue in its original shared login and signup form using Chromium with JavaScript disabled. The form depended on the React submit handler and fell back to a native GET, placing credentials in the URL. Codex set the form method to POST. A [browser regression test](../tests/e2e/workspace.spec.ts) observed the GET before the fix and passed after verifying POST with an empty query string on both routes.

## Hosted startup

Codex gave the user an inline Docker Command that worked in a local shell. Render passed the quoted command body to Bash as a filename, and the user’s deploy log recorded exit status 127 before the database migration ran. Codex moved the startup body into a file and verified that invoking Bash with the file path ran the migrations and started both the API and the ingestion worker in a disposable Docker stack.

The original 25-second extraction deadline was tested on a development machine but was too short for a cold parser under the hosted service’s CPU quota. Codex reproduced `PARSER_TIMEOUT` with the affected PDF in a network-disabled container limited to 0.1 CPU and 512 MB. The parser now starts using Node’s built-in TypeScript support, loads only the configured tokenizer vocabulary, and keeps a 60-second extraction deadline. Under the same limits, it produced 54 chunks from all three pages in about 30 seconds.

The chat adapter originally retried transient generation failures on the same Gemini model. The hosted API returned `AI_UNAVAILABLE` after 52.7 seconds with a completed query embedding and no completed generation or verification. Codex added an optional second Gemini model for the existing retry and left time for citation verification. A synthetic regression forced both primary generation calls to return 503 and received a verified citation from live Gemini 3.5 Flash-Lite.

The ingestion worker originally restarted an entire job when a later embedding batch failed. Hosted logs showed the same sequence of successful embedding batches being repeated. The worker now retries the affected batch in place and honors the provider’s retry delay. A synthetic 36-page upload finished with live Gemini after an injected throttle on the second batch, with all page locators preserved.

The composer initially retained a submitted draft while rendering the same question as a pending bubble. The refresh control also omitted the open conversation. A Chromium regression holds a chat response, checks that sending clears the composer immediately, then adds a separate saved turn and verifies that refresh loads it without clearing a new draft.
