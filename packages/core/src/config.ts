import { z } from "zod";

const providers = z.enum(["openai", "gemini"]);
const optionalValue = z.preprocess((input) => input === "" ? undefined : input, z.string().trim().min(1).optional());
const optionalModel = z.preprocess((input) => input === "" ? undefined : input, z.string().regex(/^[A-Za-z0-9._-]+$/).optional());

const size = (fallback: number, max: number) => z.coerce.number().int().min(1).max(max).default(fallback);

export const configSchema = z.object({
  DATABASE_URL: z.url(),
  APP_ORIGIN: z.url().default("http://localhost:3000"),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  PORT: size(4000, 65535),
  MAX_FILE_BYTES: size(20 * 1024 * 1024, 20 * 1024 * 1024),
  MAX_PDF_PAGES: size(200, 200),
  MAX_EXTRACTED_TOKENS: size(50000, 50000),
  AI_PROVIDER: z.preprocess((input) => input === "" ? undefined : input, providers.optional()),
  CHAT_MODEL: optionalModel,
  GEMINI_FALLBACK_CHAT_MODEL: optionalModel,
  EMBEDDING_MODEL: optionalModel,
  EMBEDDING_DIMENSIONS: z.coerce.number().pipe(z.literal(1536)).default(1536),
  TRUST_WEB_CLIENT_IP: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  TELEMETRY_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  OPENAI_API_KEY: optionalValue,
  GEMINI_API_KEY: optionalValue,
}).superRefine((value, ctx) => {
  const origin = new URL(value.APP_ORIGIN);
  if (origin.origin !== value.APP_ORIGIN || !["http:", "https:"].includes(origin.protocol)
    || (origin.protocol === "https:" && !value.COOKIE_SECURE)
    || (origin.protocol === "http:" && (value.COOKIE_SECURE || !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)))) {
    ctx.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "Use localhost HTTP with insecure cookies or HTTPS with secure cookies." });
  }
}).transform((value) => {
  const AI_PROVIDER = value.AI_PROVIDER ?? (value.GEMINI_API_KEY && !value.OPENAI_API_KEY ? "gemini" : "openai");
  return {
    ...value, AI_PROVIDER,
    CHAT_MODEL: value.CHAT_MODEL ?? (AI_PROVIDER === "gemini" ? "gemini-3.1-flash-lite" : "gpt-4.1-mini"),
    EMBEDDING_MODEL: value.EMBEDDING_MODEL ?? (AI_PROVIDER === "gemini" ? "gemini-embedding-2" : "text-embedding-3-small"),
  };
}).superRefine((value, ctx) => {
  if (value.AI_PROVIDER === "gemini") {
    if (!value.CHAT_MODEL.startsWith("gemini-")) {
      ctx.addIssue({ code: "custom", path: ["CHAT_MODEL"], message: "Choose a Gemini chat model." });
    }
    if (value.EMBEDDING_MODEL !== "gemini-embedding-2") {
      ctx.addIssue({ code: "custom", path: ["EMBEDDING_MODEL"], message: "Use gemini-embedding-2 with the Gemini adapter." });
    }
  } else if (value.CHAT_MODEL.startsWith("gemini-") || value.EMBEDDING_MODEL.startsWith("gemini-")) {
    ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "Set AI_PROVIDER=gemini for Gemini models." });
  }
  const fallback = value.GEMINI_FALLBACK_CHAT_MODEL;
  if (fallback && (value.AI_PROVIDER !== "gemini" || !fallback.startsWith("gemini-") || fallback === value.CHAT_MODEL)) {
    ctx.addIssue({ code: "custom", path: ["GEMINI_FALLBACK_CHAT_MODEL"], message: "Choose a different Gemini chat model for fallback." });
  }
});

export type Config = z.infer<typeof configSchema>;

export function config() {
  const result = configSchema.safeParse(process.env);
  if (!result.success) throw new Error("Check environment settings for " + result.error.issues.map((issue) => issue.path.join(".")).join(", "));
  return result.data;
}
