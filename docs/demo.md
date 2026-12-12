# DocLens demo

[Watch the 84-second walkthrough](https://doclens-virallens.vercel.app/demo)

[Download the original WebM recording](https://raw.githubusercontent.com/chetanchauhan64/doclens-virallens/main/docs/demo.webm) · [View the workspace preview](workspace.png)

The captioned recording uses live Gemini requests and synthetic PDFs in an isolated local DocLens stack. It shows signup, table indexing, citation inspection, saving an answer to the research desk, and abstention on an unsupported question. It then replaces the rates sheet and verifies that the cited Atlas fee changes from 450 USD to 520 USD before deleting the document.

The design choice highlighted at the end is the corpus revision check. Retrieval starts from the signed-in owner’s ready and current sources. Publication checks that revision again so older jobs and answers cannot publish against replaced or deleted evidence.

## Re-record the walkthrough

To record a live demo, start a local DocLens instance with its AI provider configured. The walkthrough creates a synthetic account in that instance. Set `DOCLENS_DEMO_ORIGIN` to the app’s local HTTP origin and enable recording.

```bash
RECORD_BROWSER_TEST=1 DOCLENS_DEMO_ORIGIN=http://localhost:3000 \
  npm run test:e2e -- --grep 'Submission walkthrough'
```

For a deterministic recording, leave `DOCLENS_DEMO_ORIGIN` unset and follow the browser test setup in the [README](../README.md). Set `RECORD_BROWSER_TEST=1` and run the same Playwright test. Playwright writes the WebM under `test-results/` unless you specify a different output directory.
