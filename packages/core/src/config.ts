import { z } from "zod";

const size = (fallback: number, max: number) => z.coerce.number().int().min(1).max(max).default(fallback);

export const configSchema = z.object({
  DATABASE_URL: z.url(),
  APP_ORIGIN: z.url().default("http://localhost:3000"),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  PORT: size(4000, 65535),
  MAX_FILE_BYTES: size(20 * 1024 * 1024, 20 * 1024 * 1024),
  MAX_PDF_PAGES: size(200, 200),
  MAX_EXTRACTED_TOKENS: size(50000, 50000),
  CHAT_MODEL: z.string().min(1).default("gpt-4.1-mini"),
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  EMBEDDING_DIMENSIONS: z.coerce.number().pipe(z.literal(1536)).default(1536),
  TRUST_WEB_CLIENT_IP: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  TELEMETRY_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  OPENAI_API_KEY: z.string().optional(),
}).superRefine((value, ctx) => {
  const origin = new URL(value.APP_ORIGIN);
  if (origin.origin !== value.APP_ORIGIN || !["http:", "https:"].includes(origin.protocol)
    || (origin.protocol === "https:" && !value.COOKIE_SECURE)
    || (origin.protocol === "http:" && (value.COOKIE_SECURE || !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)))) {
    ctx.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "Use localhost HTTP with insecure cookies or HTTPS with secure cookies." });
  }
});

export type Config = z.infer<typeof configSchema>;

export function config() {
  const result = configSchema.safeParse(process.env);
  if (!result.success) throw new Error("Check environment settings for " + result.error.issues.map((issue) => issue.path.join(".")).join(", "));
  return result.data;
}
