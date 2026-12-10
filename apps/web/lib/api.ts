export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public corpusRevision?: number) {
    super(message);
  }
}

export function failure(status: number, body: { error?: { code?: string; message?: string; corpusRevision?: number } }) {
  return new ApiFailure(status, body.error?.code ?? "REQUEST_FAILED", body.error?.message ?? "The request could not be completed.", body.error?.corpusRevision);
}

export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method, cache: "no-store",
    ...(data === undefined ? {} : { body: JSON.stringify(data), headers: { "Content-Type": "application/json" } }),
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw failure(response.status, body);
  return body as T;
}
