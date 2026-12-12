import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "../../components/brand";

const video = "/demo/doclens-demo.mp4";
const description = "See how DocLens answers questions about private documents and shows the passages behind its answers.";

export const metadata: Metadata = {
  title: "DocLens Demo | Chat With Your Documents",
  description,
};

export default function DemoPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-14 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--line)] py-5">
        <Brand />
        <nav aria-label="Project links" className="flex flex-wrap items-center gap-2">
          <a className="secondary" href="https://github.com/chetanchauhan64/doclens-virallens">GitHub repository</a>
          <Link className="primary" href="/">Open live app</Link>
        </nav>
      </header>

      <section aria-labelledby="demo-title" className="pb-6 pt-8 sm:pt-10">
        <h1 id="demo-title" className="text-3xl font-bold tracking-tight sm:text-4xl">
          DocLens demo
        </h1>
        <p className="mt-2 max-w-2xl text-[var(--muted)]">{description}</p>
      </section>

      <figure>
        <video
          className="block aspect-[8/5] w-full rounded-xl border border-[var(--line)] bg-slate-950"
          aria-label="DocLens product walkthrough"
          aria-describedby="demo-caption"
          controls
          playsInline
          preload="metadata"
          poster="/demo/workspace.png"
          width={1440}
          height={900}
        >
          <source src={video} type="video/mp4" />
          Your browser cannot play this video. Open the MP4 directly using the link below.
        </video>
        <figcaption id="demo-caption" className="mt-3 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 text-sm text-[var(--muted)]">
          <span>84 seconds · Captioned · Recorded in an isolated local stack with live Gemini and synthetic PDFs</span>
          <span>Playback unavailable? <a className="text-button underline" href={video}>Open the MP4 directly</a></span>
        </figcaption>
      </figure>

      <div className="mt-8 grid gap-6 border-t border-[var(--line)] pt-6 sm:grid-cols-2">
        <section aria-labelledby="walkthrough-title">
          <h2 id="walkthrough-title" className="text-lg font-semibold tracking-tight">What the walkthrough covers</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-[var(--muted)]">
            <li>Create an account, upload a PDF, and wait for its table to be indexed.</li>
            <li>Ask a document question, inspect the cited passage, and save the answer to the research desk.</li>
            <li>See DocLens abstain when the selected sources lack evidence.</li>
            <li>Replace the PDF, verify the cited Atlas fee changes from 450 USD to 520 USD, and delete the document.</li>
          </ul>
        </section>
        <section aria-labelledby="decision-title" className="rounded-xl border border-[var(--line)] bg-white p-5">
          <h2 id="decision-title" className="text-lg font-semibold tracking-tight">The engineering decision</h2>
          <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
            DocLens checks the corpus revision again before publishing. A late indexing job or generated answer cannot
            publish against evidence that has since been replaced or deleted.
          </p>
        </section>
      </div>
    </main>
  );
}
