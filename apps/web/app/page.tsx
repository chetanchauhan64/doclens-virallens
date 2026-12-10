export default function Landing() {
  return <main className="mx-auto max-w-3xl px-6 py-24">
    <p className="font-semibold text-blue-700">DocLens</p>
    <h1 className="mt-4 text-5xl font-semibold tracking-tight">Find answers in your documents</h1>
    <div className="mt-7 flex gap-4"><a href="/signup" className="primary">Create account</a><a href="/login" className="primary">Sign in</a></div>
    <p className="mt-4 max-w-lg text-lg text-slate-600">Upload a PDF or text file, ask a question, and check the cited passage in context.</p>
  </main>;
}
