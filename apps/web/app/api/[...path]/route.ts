import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const badPath = path.some((part) => !/^[a-zA-Z0-9_-]+$/.test(part));
  if (badPath || !["v1", "health"].includes(path[0] ?? "")) {
    return Response.json({ error: { code: "NOT_FOUND", message: "This route was not found." } }, { status: 404 });
  }
  const base = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";
  const target = new URL((path[0] === "health" ? "/" : "/api/") + path.join("/"), base);
  target.search = request.nextUrl.search;
  const headers = new Headers();
  for (const name of ["origin", "cookie", "content-type", "x-doclens-client-ip"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const upstream = await fetch(target, {
      method: request.method, headers, body: request.body, duplex: "half",
      cache: "no-store", redirect: "manual", signal: AbortSignal.any([request.signal, AbortSignal.timeout(90000)]),
    } as RequestInit & { duplex: "half" });
    const response = new Headers({ "cache-control": "no-store" });
    for (const name of ["content-type", "content-disposition", "x-content-type-options", "retry-after", "ratelimit", "ratelimit-policy", "x-request-id"]) {
      const value = upstream.headers.get(name);
      if (value) response.set(name, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) response.append("set-cookie", cookie);
    return new Response(upstream.body, { status: upstream.status, headers: response });
  } catch {
    return Response.json(
      { error: { code: "UNAVAILABLE", message: "The service could not be reached. Please retry.", requestId: crypto.randomUUID() } },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
