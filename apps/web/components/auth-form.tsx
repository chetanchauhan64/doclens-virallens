"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { credentials } from "@doclens/shared";
import { api } from "../lib/api";
import { Brand } from "./brand";

export function AuthForm({ signup }: { signup: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"connecting" | "submitting" | null>(null);
  const [error, setError] = useState("");
  const warmup = useRef<{ startedAt: number; ready: Promise<boolean> } | null>(null);

  useEffect(() => {
    const visit = new AbortController();
    const check = { startedAt: Date.now(), ready: waitForBackend(visit.signal) };
    warmup.current = check;
    void check.ready.then((ready) => {
      if (!ready && warmup.current === check) warmup.current = null;
    });
    return () => visit.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const result = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
    if (!result.success) {
      setError(result.error.issues[0]?.path[0] === "email" ? "Enter a valid email address." : "Use a password between 10 and 128 characters.");
      return;
    }
    setBusy("connecting");
    try {
      if (!warmup.current || Date.now() - warmup.current.startedAt >= 14 * 60_000) {
        warmup.current = { startedAt: Date.now(), ready: waitForBackend() };
      }
      if (!await warmup.current.ready) {
        warmup.current = null;
        throw new Error("DocLens is still starting. Try again in a moment.");
      }
      setBusy("submitting");
      await api(signup ? "/auth/signup" : "/auth/login", "POST", result.data);
      router.replace("/app");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Please retry.");
      setBusy(null);
    }
  }
  return <main className="auth-page">
    <Brand />
    <section className="auth-card">
      <h1>{signup ? "Create your account" : "Welcome back"}</h1>
      <p>{signup ? "Start a private workspace for your documents." : "Sign in to your document workspace."}</p>
      <form method="post" onSubmit={submit}>
        <label htmlFor="email">Email</label>
        <input name="email" id="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" />
        <label htmlFor="password">Password</label>
        <input name="password" id="password" type="password" required minLength={10} maxLength={128} autoComplete={signup ? "new-password" : "current-password"} />
        {signup && <small>Use 10–128 characters. This take-home app has no password recovery.</small>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy !== null}>{busy === "connecting" ? "Connecting…" :
          busy === "submitting" ? "Please wait…" : signup ? "Create account" : "Sign in"} <ArrowRight size={16} /></button>
      </form>
      <p>{signup ? "Already have an account? " : "New to DocLens? "}<Link href={signup ? "/login" : "/signup"}>{signup ? "Sign in" : "Create an account"}</Link></p>
    </section>
  </main>;
}

async function waitForBackend(visit?: AbortSignal) {
  const timeout = AbortSignal.timeout(65_000);
  const signal = visit ? AbortSignal.any([visit, timeout]) : timeout;
  while (!signal.aborted) {
    try {
      const response = await fetch("/api/health/ready", { cache: "no-store", credentials: "omit", signal });
      if (response.ok && (await response.json()).status === "ready") return true;
    } catch {
      // Retry while the host is starting or the browser is reconnecting.
    }
    if (!signal.aborted) await new Promise<void>((resolve) => setTimeout(resolve, 2500));
  }
  return false;
}
