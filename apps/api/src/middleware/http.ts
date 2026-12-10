import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { ZodError } from "zod";
import type { User } from "@doclens/shared";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

export const missing = () => new ApiError(404, "NOT_FOUND", "This item was not found.");
export const unauthorized = () => new ApiError(401, "UNAUTHENTICATED", "Please sign in to continue.");
export const staleCorpus = (corpusRevision: number) => new ApiError(409, "CORPUS_CHANGED", "Your document library changed. Start a new chat.", { corpusRevision });

export const requestPolicy = (origin: string): RequestHandler => (req, res, next) => {
  res.locals.requestId = randomUUID();
  res.set({ "Cache-Control": "no-store", "X-Request-Id": res.locals.requestId });
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin") !== origin) {
    return next(new ApiError(403, "INVALID_ORIGIN", "This request did not come from the application."));
  }
  next();
};

export const requireJson: RequestHandler = (req, _res, next) => {
  if (!req.is("application/json")) return next(new ApiError(415, "JSON_REQUIRED", "Send an application/json request."));
  next();
};

export function signedIn(res: Response): User & { sessionId: string } {
  if (!res.locals.user) throw unauthorized();
  return res.locals.user;
}

export const limit = (max: number, windowMs: number, keyGenerator?: (req: Request, res: Response) => string) =>
  rateLimit({
    limit: max, windowMs, standardHeaders: "draft-7", legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (_req, _res, next) => next(new ApiError(429, "RATE_LIMIT", "Too many requests. Wait a moment and retry.")),
  });

export const errors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const validation = error instanceof ZodError;
  let failure: ApiError;
  if (error instanceof ApiError) failure = error;
  else if (validation) {
    const field = error.issues[0]?.path[0];
    const hint = field === "email" ? "Enter a valid email address." :
      field === "password" ? "Use a password between 10 and 128 characters." :
      field === "question" ? "Enter a question between 1 and 2,000 characters." : "Check the supplied fields and try again.";
    failure = new ApiError(422, "INVALID_INPUT", hint);
  } else if (typeof error === "object" && error && "type" in error && error.type === "entity.too.large") {
    failure = new ApiError(413, "BODY_TOO_LARGE", "The request exceeds the size limit.");
  } else if (error instanceof SyntaxError && "body" in error) {
    failure = new ApiError(422, "INVALID_JSON", "Send a valid JSON request.");
  } else {
    failure = new ApiError(503, "SERVICE_UNAVAILABLE", "The service could not complete the request. Please retry.");
    console.error(JSON.stringify({ requestId: res.locals.requestId, code: failure.code }));
  }
  res.status(failure.status).json({
    error: { code: failure.code, message: failure.message, requestId: res.locals.requestId ?? randomUUID(), ...failure.details },
  });
};
