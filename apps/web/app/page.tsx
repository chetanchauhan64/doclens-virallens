import Link from "next/link";
import { ArrowRight, BookOpenCheck, Files, ShieldCheck } from "lucide-react";
import { Brand } from "../components/brand";

const features = [
  { icon: Files, title: "Work with your own files", body: "Upload text-based PDFs and UTF-8 text. Choose which files to search for each question." },
  { icon: BookOpenCheck, title: "Check the passage", body: "Open a citation to see its excerpt, page or line range, and document version." },
  { icon: ShieldCheck, title: "Manage your library", body: "Replace a file when it changes. Delete it to remove its stored content and clear your chats." },
];

export default function Landing() {
  return <main className="landing">
    <header className="landing-nav"><Brand /><nav aria-label="Account"><Link href="/login" className="secondary">Sign in</Link></nav></header>
    <section className="landing-hero">
      <div>
        <h1>Find the answer.<br /><span>Read the source.</span></h1>
        <p>Ask questions about your documents and see the passages that support each answer.</p>
        <Link href="/signup" className="primary">Create account <ArrowRight size={18} /></Link>
      </div>
      <div className="document-art" aria-hidden="true">
        <div className="paper paper-back" />
        <div className="paper paper-front">
          <div className="paper-title" /><div className="paper-line wide" /><div className="paper-line medium" />
          <div className="paper-highlight"><div className="paper-line wide" /><div className="paper-line short" /></div>
          <div className="paper-line wide" /><div className="paper-line medium" /><div className="paper-grid" />
        </div>
        <span><BookOpenCheck size={32} strokeWidth={1.55} /></span>
      </div>
    </section>
    <section className="landing-features" aria-label="How DocLens works">
      {features.map(({ icon: Icon, title, body }) => <article key={title}><Icon size={22} /><h2>{title}</h2><p>{body}</p></article>)}
    </section>
    <footer className="landing-footer">
      <Brand />
      <p>DocLens sends extracted text and relevant passages to the configured AI provider, Google Gemini or OpenAI. Review your provider’s data settings before uploading sensitive files.</p>
    </footer>
  </main>;
}
