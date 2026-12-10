import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "@doclens/shared";
import { Workspace } from "../../components/workspace";

export const dynamic = "force-dynamic";

export default async function Application() {
  const cookie = (await cookies()).get("doclens_session");
  if (!cookie) redirect("/login");
  const origin = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";
  let response: Response;
  try {
    response = await fetch(new URL("/api/v1/auth/me", origin), {
      headers: { cookie: "doclens_session=" + cookie.value }, cache: "no-store", signal: AbortSignal.timeout(5000),
    });
  } catch {
    return <main className="auth-page"><p role="alert">DocLens is temporarily unavailable. Reload this page to retry.</p></main>;
  }
  if (response.status === 401) redirect("/login");
  if (!response.ok) return <main className="auth-page"><p role="alert">DocLens is temporarily unavailable. Reload this page to retry.</p></main>;
  const provider = response.headers.get("X-DocLens-AI-Provider") === "gemini" ? "Google Gemini" : "OpenAI";
  return <Workspace user={(await response.json()) as User} provider={provider} />;
}
