# Submission demo

[Watch the 95-second walkthrough](demo.webm) or [view the workspace preview](workspace.png).

The walkthrough uses a real DocLens workspace, synthetic documents, and the deterministic AI fixture adapter. A label appears on the recording. The walkthrough shows signup, PDF table ingestion, exact citation inspection, private notes and saved answers, abstention, version replacement, document deletion, and the decision to enforce a corpus revision boundary before saving an answer.

The decision to defend is clearing previous chats and notes atomically with a corpus revision change. Combined with owner-scoped current-version retrieval and final publication checks, this keeps outdated evidence out of new answers even if an old worker or model request finishes afterward. The trade-off is conversation history.

To reproduce, build the web workspace and configure the disposable PostgreSQL database and Playwright browser as shown in the [README](../README.md). Set `RECORD_BROWSER_TEST=1` and run the command below.

```bash
npm run test:e2e -- --grep 'Submission walkthrough'
```

Playwright writes the video under `test-results/`. The desktop acceptance suite also verifies that a separate browser account cannot open the owner’s chat, and that replacement and deletion clear an open second tab.
