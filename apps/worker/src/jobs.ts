import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { ProviderError, retryProvider, sqlVector, type Ai } from "@doclens/core/ai";
import { transaction, invalidateCorpus, ownerRevision, type Database } from "@doclens/core/db";
import type { Config } from "@doclens/core/config";
import { ParseError, type Parsed } from "./chunk.js";
import { extract } from "./parser.js";

type Job = { id: string; owner_id: string; document_id: string; version: number; attempts: number; lease_token: string };
const due = `((state='queued' AND available_at <= clock_timestamp()) OR (state='processing' AND lease_until <= clock_timestamp()))`;
const current = `owner_id=$1 AND id=$2 AND document_id=$3 AND version=$4 AND lease_token=$5
  AND state='processing' AND lease_until > clock_timestamp()`;
const parameters = (job: Job) => [job.owner_id, job.id, job.document_id, job.version, job.lease_token] as const;
const embeddingRetry = { maxRetryAfterMs: 90_000, throttleDelayMs: 60_000 };

export async function claim(db: Database, embeddingModel?: string): Promise<Job | null> {
  return transaction(db, async (client) => {
    if (embeddingModel !== undefined) {
      const profile = await client.query("SELECT 1 FROM embedding_profile WHERE model=$1 AND dimensions=1536 FOR SHARE", [embeddingModel]);
      if (!profile.rowCount) return null;
    }
    const { rows: [owner] } = await client.query<{ id: string }>(`
      SELECT u.id FROM users u WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE owner_id=u.id AND ${due})
      ORDER BY (SELECT min(available_at) FROM ingestion_jobs WHERE owner_id=u.id AND ${due}), u.id
      LIMIT 1 FOR UPDATE OF u SKIP LOCKED`);
    if (!owner) return null;
    const { rows: [job] } = await client.query<Job>(`
      SELECT * FROM ingestion_jobs WHERE owner_id=$1 AND ${due}
      ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, [owner.id]);
    if (!job) return null;
    if (job.attempts >= 3) {
      await client.query(`UPDATE ingestion_jobs SET state='failed', lease_token=NULL, lease_until=NULL,
        last_error_code='WORKER_INTERRUPTED' WHERE owner_id=$1 AND id=$2`, [owner.id,job.id]);
      await setDocumentState(client, job, "failed", "WORKER_INTERRUPTED");
      return null;
    }
    const token = randomUUID();
    const { rows: [leased] } = await client.query<Job>(`UPDATE ingestion_jobs
      SET state='processing', attempts=attempts+1, lease_token=$3, lease_until=clock_timestamp()+interval '45 seconds'
      WHERE owner_id=$1 AND id=$2 RETURNING *`, [owner.id,job.id,token]);
    await setDocumentState(client, job, "processing");
    return leased ?? null;
  });
}

function setDocumentState(client: PoolClient, job: Job, state: string, error: string | null = null) {
  return client.query(`UPDATE documents SET status=$4, error_code=$5, updated_at=now()
    WHERE owner_id=$1 AND id=$2 AND version=$3`, [job.owner_id,job.document_id,job.version,state,error]);
}

async function heartbeat(db: Database, job: Job) {
  return transaction(db, async (client) => {
    await ownerRevision(client, job.owner_id);
    const result = await client.query(`UPDATE ingestion_jobs SET lease_until=clock_timestamp()+interval '45 seconds'
      WHERE ${current}`, [...parameters(job)]);
    return result.rowCount === 1;
  });
}

async function fail(db: Database, job: Job, code: string, retry: boolean, providerDelayMs = 0) {
  await transaction(db, async (client) => {
    await ownerRevision(client, job.owner_id);
    const state = retry && job.attempts < 3 && providerDelayMs <= 15 * 60_000 ? "queued" : "failed";
    const wait = Math.max(1500 * 2 ** job.attempts, providerDelayMs) + Math.floor(Math.random() * 1000);
    const result = await client.query(`UPDATE ingestion_jobs SET state=$6, last_error_code=$7,
      lease_token=NULL, lease_until=NULL, available_at=clock_timestamp()+$8*interval '1 millisecond' WHERE ${current}`,
    [...parameters(job), state, code, wait]);
    if (result.rowCount) await setDocumentState(client, job, state, state === "failed" ? code : null);
  });
}

async function publish(db: Database, job: Job, parsed: Parsed, vectors: ReturnType<typeof sqlVector>[]) {
  return transaction(db, async (client) => {
    await ownerRevision(client, job.owner_id);
    const claimed = await client.query(`UPDATE ingestion_jobs SET state='completed', lease_token=NULL, lease_until=NULL,last_error_code=NULL
       WHERE ${current}`, [...parameters(job)]);
    if (!claimed.rowCount) return false;
    const records = parsed.chunks.map((chunk, ordinal) => ({
      ordinal, text: chunk.text, page: chunk.page, start: chunk.lineStart, finish: chunk.lineEnd,
      tokens: chunk.tokens, embedding: vectors[ordinal],
    }));
    await client.query(`INSERT INTO chunks(owner_id,document_id,version,ordinal,page_number,line_start,line_end,text,token_count,embedding)
      SELECT $1,$2,$3,ordinal,page,start,finish,text,tokens,embedding::vector
      FROM jsonb_to_recordset($4) AS c(ordinal int,page int,start int,finish int,text text,tokens int,embedding text)`,
    [job.owner_id,job.document_id,job.version,JSON.stringify(records)]);
    await client.query(`UPDATE documents SET status='ready',page_count=$4,warnings=$5,error_code=NULL,updated_at=now()
      WHERE owner_id=$1 AND id=$2 AND version=$3`,
    [job.owner_id,job.document_id,job.version,parsed.pageCount,JSON.stringify(parsed.warnings)]);
    await invalidateCorpus(client, job.owner_id);
    return true;
  });
}

export async function processJob(db: Database, config: Config, ai: Ai, job: Job, stop?: AbortSignal) {
  const lease = new AbortController();
  const deadline = AbortSignal.timeout(8 * 60_000);
  const signal = AbortSignal.any(stop ? [stop, lease.signal, deadline] : [lease.signal, deadline]);
  let pendingHeartbeat = false;
  const timer = setInterval(() => {
    if (pendingHeartbeat || signal.aborted) return;
    pendingHeartbeat = true;
    void heartbeat(db, job).then((live) => { if (!live) lease.abort(); }, () => lease.abort())
      .finally(() => { pendingHeartbeat = false; });
  }, 10000);
  try {
    const { rows: [file] } = await db.query<{ mime: string; content: Buffer }>(`
      SELECT d.mime, f.content FROM documents d JOIN document_files f
        ON (f.owner_id,f.document_id,f.version)=(d.owner_id,d.id,d.version)
      JOIN ingestion_jobs j ON (j.owner_id,j.document_id,j.version)=(d.owner_id,d.id,d.version)
      WHERE d.owner_id=$1 AND j.id=$2 AND d.id=$3 AND d.version=$4 AND j.lease_token=$5 AND j.lease_until > clock_timestamp()`,
    [...parameters(job)]);
    if (!file) return false;
    const started = performance.now();
    const parsed = await extract(file.content, file.mime, config, signal);
    const parsedAt = performance.now();
    const uniqueText = [...new Set(parsed.chunks.map(({ text }) => text))];
    const vectors = new Map<string, ReturnType<typeof sqlVector>>();
    for (let offset = 0; offset < uniqueText.length; offset += 32) {
      signal.throwIfAborted();
      if (!await heartbeat(db, job)) return false;
      const batch = uniqueText.slice(offset, offset + 32);
      const embeddings = await retryProvider(() => ai.embed(batch, signal), signal, embeddingRetry);
      if (embeddings.length !== batch.length) throw new ProviderError(false);
      for (const [index, text] of batch.entries()) vectors.set(text, sqlVector(embeddings[index]));
    }
    signal.throwIfAborted();
    const embeddedAt = performance.now();
    const published = await publish(db, job, parsed, parsed.chunks.map(({ text }) => vectors.get(text)!));
    if (published && config.TELEMETRY_ENABLED) console.info(JSON.stringify({ event: "ingestion_complete", pages: parsed.pageCount,
      chunks: parsed.chunks.length, uniqueTexts: uniqueText.length, parseMs: Math.round(parsedAt - started),
      embedMs: Math.round(embeddedAt - parsedAt), publishMs: Math.round(performance.now() - embeddedAt) }));
    return published;
  } catch (error) {
    if (lease.signal.aborted || stop?.aborted) return false;
    if (deadline.aborted) {
      await fail(db, job, "EMBEDDING_UNAVAILABLE", true);
      return false;
    }
    const code = error instanceof ParseError ? error.message :
      error instanceof ProviderError ? error.code === "AI_UNAVAILABLE" ? "EMBEDDING_UNAVAILABLE" : error.code : "INDEXING_FAILED";
    const failure = error instanceof ProviderError ? error : undefined;
    const wait = failure?.retryAfterMs ?? (failure?.httpStatus === 429 ? embeddingRetry.throttleDelayMs : 0);
    if (failure && config.TELEMETRY_ENABLED) console.warn(JSON.stringify({ event: "embedding_failed", code, attempt: job.attempts,
      httpStatus: failure.httpStatus, retryAfterMs: wait }));
    await fail(db, job, code, failure?.retryable ?? false, wait);
    return false;
  } finally {
    clearInterval(timer);
  }
}

export async function work(db: Database, config: Config, ai: Ai, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const job = await claim(db, config.EMBEDDING_MODEL);
      if (job) {
        await processJob(db, config, ai, job, signal);
        continue;
      }
    } catch {
      console.error(JSON.stringify({ code: "WORKER_DATABASE_UNAVAILABLE" }));
    }
    await delay(950, undefined, { signal }).catch(() => undefined);
  }
}
