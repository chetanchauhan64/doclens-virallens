import { createHash } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { uuid, versionInput, versionNumber, type DocumentInfo, type Library } from "@doclens/shared";
import type { Config } from "@doclens/core/config";
import { invalidateCorpus, ownerRevision, transaction, type Database } from "@doclens/core/db";
import { ApiError, limit, missing, requireJson, signedIn } from "../middleware/http.js";

const projection = `id, name, mime, size_bytes AS "sizeBytes", version, status, page_count AS "pageCount",
  warnings, error_code AS "errorCode", created_at AS "createdAt", updated_at AS "updatedAt"`;
const active = "'queued','processing'";
const versionMismatch = () => new ApiError(409, "VERSION_CHANGED", "The document changed. Refresh it and retry.");

function input(req: Request) {
  if (!req.file?.size) throw new ApiError(422, "EMPTY_FILE", "Choose a file with content.");
  const file = req.file;
  const name = (Buffer.from(file.originalname, "latin1").toString("utf8").includes("\uFFFD")
    ? file.originalname : Buffer.from(file.originalname, "latin1").toString("utf8"))
    .split(/[\\/]/).at(-1)!.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  const extension = /\.(pdf|txt)$/i.exec(name)?.[1]?.toLowerCase();
  if (!extension || name.length > 180) throw new ApiError(415, "UNSUPPORTED_FILE", "Choose a PDF or UTF-8 TXT file with a name up to 180 characters.");
  const mime = extension === "pdf" ? "application/pdf" : "text/plain";
  if (file.mimetype !== mime && file.mimetype !== "application/octet-stream") {
    throw new ApiError(415, "UNSUPPORTED_FILE", "The file type does not match its extension.");
  }
  const pdf = /^%PDF-\d\.\d(?:\r|\n)/.test(file.buffer.subarray(0, 16).toString("latin1"));
  if (mime === "application/pdf" && !pdf) throw new ApiError(422, "INVALID_PDF", "The file does not have a valid PDF signature.");
  if (mime === "text/plain") {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(file.buffer);
      if (pdf || /[\x00-\x08\x0E-\x1F\x7F]/.test(decoded) || !decoded.trim()) throw new Error("Invalid text");
    } catch {
      throw new ApiError(422, "INVALID_TEXT", "Choose a nonempty UTF-8 text file.");
    }
  }
  return { name, mime, bytes: file.buffer, size: file.size, hash: createHash("sha256").update(file.buffer).digest() };
}

export function documentRoutes(db: Database, settings: Config) {
  const router = Router();
  const uploadLimit = limit(5, 60_000, (_req, res) => signedIn(res).id);
  const multipart = multer({ limits: { fileSize: settings.MAX_FILE_BYTES + 1, files: 1, fields: 1, fieldSize: 40, parts: 3, headerPairs: 24 } }).single("file");
  let transfers = 0;
  const upload: RequestHandler = (req, res, next) => {
    if (!req.is("multipart/form-data")) return next(new ApiError(415, "MULTIPART_REQUIRED", "Send one multipart file."));
    if (transfers >= 8) return next(new ApiError(429, "UPLOAD_BUSY", "Too many uploads are in progress. Retry shortly."));
    transfers++;
    let released = false;
    const release = () => {
      if (!released) transfers--;
      released = true;
    };
    res.once("finish", release);
    res.once("close", release);
    multipart(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" || (req.file?.size ?? 0) > settings.MAX_FILE_BYTES) {
        return next(new ApiError(413, "FILE_TOO_LARGE", "The file exceeds the upload limit."));
      }
      if (error) return next(new ApiError(422, "BAD_MULTIPART", "Send exactly one file and the expected fields."));
      next();
    });
  };

  router.get("/", async (_req, res) => {
    const { id: owner } = signedIn(res);
    const { rows } = await db.query<{ corpus_revision: string; documents: DocumentInfo[] }>(`
      SELECT u.corpus_revision, (SELECT coalesce(jsonb_agg(to_jsonb(d)), '[]') FROM
       (SELECT ${projection} FROM documents WHERE owner_id = u.id ORDER BY updated_at DESC, id) d) AS documents
      FROM users u WHERE u.id = $1
    `, [owner]);
    if (!rows[0]) throw missing();
    res.json({ documents: rows[0].documents, corpusRevision: Number(rows[0].corpus_revision) } satisfies Library);
  });

  router.get("/:id", async (req, res) => {
    const { rows } = await db.query<DocumentInfo>(`SELECT ${projection} FROM documents WHERE owner_id=$1 AND id=$2`,
      [signedIn(res).id, uuid.parse(req.params.id)]);
    if (!rows[0]) throw missing();
    res.json(rows[0]);
  });

  router.get("/:id/file", async (req, res) => {
    const version = z.coerce.number().pipe(versionNumber).optional().parse(req.query.expectedVersion);
    const { rows } = await db.query<{ name: string; version: number; content: Buffer | null }>(`
      SELECT d.name, d.version, CASE WHEN $3::integer IS NULL OR d.version = $3 THEN f.content END AS content
      FROM documents d JOIN document_files f USING (owner_id) WHERE d.owner_id=$1 AND d.id=$2
        AND f.document_id=d.id AND f.version=d.version
    `, [signedIn(res).id, uuid.parse(req.params.id), version]);
    const row = rows[0];
    if (!row) throw missing();
    if (!row.content) throw versionMismatch();
    res.attachment(row.name).type("application/octet-stream").send(row.content);
  });

  router.post("/", uploadLimit, upload, async (req, res) => {
    z.strictObject({}).parse(req.body);
    const file = input(req);
    const { id: owner } = signedIn(res);
    const result = await transaction(db, async (client) => {
      const corpusRevision = await ownerRevision(client, owner);
      const duplicate = await client.query<{ id: string }>("SELECT id FROM documents WHERE owner_id=$1 AND sha256=$2", [owner, file.hash]);
      if (duplicate.rows[0]) throw new ApiError(409, "DUPLICATE_FILE", "This file is already in your library.", { documentId: duplicate.rows[0].id });
      const { rows: [quota] } = await client.query<{ count: number; bytes: number; pending: number }>(`
        SELECT count(*)::int AS count, coalesce(sum(size_bytes),0)::int AS bytes,
          count(*) FILTER (WHERE status IN (${active}))::int AS pending
        FROM documents WHERE owner_id=$1`, [owner]);
      if (!quota || quota.count >= 25 || quota.bytes + file.size > 100 * 1024 * 1024) {
        throw new ApiError(422, "LIBRARY_LIMIT", "Your library has reached its document or storage limit.");
      }
      if (quota.pending >= 3) throw new ApiError(409, "QUEUE_FULL", "Wait for a document to finish processing.");
      const { rows: [document] } = await client.query<DocumentInfo>(`
        INSERT INTO documents(owner_id,name,mime,size_bytes,sha256) VALUES ($1,$2,$3,$4,$5) RETURNING ${projection}`,
      [owner, file.name, file.mime, file.size, file.hash]);
      if (!document) throw new Error("Document insert failed");
      await client.query("INSERT INTO document_files VALUES ($1,$2,$3,$4)", [owner, document.id, document.version, file.bytes]);
      await client.query("INSERT INTO ingestion_jobs(owner_id,document_id,version) VALUES ($1,$2,$3)", [owner, document.id, document.version]);
      return { document, corpusRevision };
    });
    res.status(202).json(result);
  });

  router.post("/:id/retry", uploadLimit, requireJson, async (req, res) => {
    const { expectedVersion } = versionInput.parse(req.body);
    const id = uuid.parse(req.params.id);
    const owner = signedIn(res).id;
    const result = await transaction(db, async (client) => {
      const corpusRevision = await ownerRevision(client, owner);
      const doc = await client.query<DocumentInfo>(`SELECT ${projection} FROM documents WHERE owner_id=$1 AND id=$2 FOR UPDATE`, [owner,id]);
      if (!doc.rows[0]) throw missing();
      if (doc.rows[0].version !== expectedVersion) throw versionMismatch();
      if (doc.rows[0].status !== "failed") throw new ApiError(409, "NOT_FAILED", "Only failed documents can be retried.");
      const { rows: [quota] } = await client.query<{ pending: number }>(`
        SELECT count(*)::int AS pending FROM documents WHERE owner_id=$1 AND status IN (${active})`, [owner]);
      if (!quota || quota.pending >= 3) throw new ApiError(409, "QUEUE_FULL", "Wait for a document to finish processing.");
      const job = await client.query(`UPDATE ingestion_jobs SET state='queued', attempts=0, available_at=now(), last_error_code=NULL
        WHERE owner_id=$1 AND document_id=$2 AND version=$3 AND state='failed'`, [owner,id,expectedVersion]);
      if (!job.rowCount) throw new ApiError(409, "NOT_FAILED", "The current indexing attempt could not be retried.");
      const { rows: [document] } = await client.query<DocumentInfo>(`
        UPDATE documents SET status='queued',error_code=NULL,updated_at=now() WHERE owner_id=$1 AND id=$2 RETURNING ${projection}`, [owner,id]);
      return { document, corpusRevision };
    });
    res.status(202).json(result);
  });
  router.put("/:id", uploadLimit, async (req, res, next) => {
    const { rowCount } = await db.query("SELECT 1 FROM documents WHERE owner_id=$1 AND id=$2",
      [signedIn(res).id, uuid.parse(req.params.id)]);
    if (!rowCount) throw missing();
    next();
  }, upload, async (req, res) => {
    const { expectedVersion } = z.strictObject({ expectedVersion: z.coerce.number().pipe(versionNumber) }).parse(req.body);
    const file = input(req);
    const id = uuid.parse(req.params.id);
    const owner = signedIn(res).id;
    const result = await transaction(db, async (client) => {
      await ownerRevision(client, owner);
      const { rows: [previous] } = await client.query<{ version: number }>(
        "SELECT version FROM documents WHERE owner_id=$1 AND id=$2 FOR UPDATE", [owner,id]);
      if (!previous) throw missing();
      if (previous.version !== expectedVersion) throw versionMismatch();
      const duplicate = await client.query<{ id: string }>("SELECT id FROM documents WHERE owner_id=$1 AND sha256=$2", [owner,file.hash]);
      if (duplicate.rows[0]) throw new ApiError(409, "DUPLICATE_FILE", "This file is already in your library.", { documentId: duplicate.rows[0].id });
      const { rows: [quota] } = await client.query<{ bytes: number; pending: number }>(`
        SELECT coalesce(sum(size_bytes),0)::int AS bytes,count(*) FILTER (WHERE status IN (${active}))::int AS pending
        FROM documents WHERE owner_id=$1 AND id<>$2`, [owner,id]);
      if (!quota || quota.bytes + file.size > 100 * 1024 * 1024) throw new ApiError(422, "LIBRARY_LIMIT", "Your library has reached its storage limit.");
      if (quota.pending >= 3) throw new ApiError(409, "QUEUE_FULL", "Wait for a document to finish processing.");
      await client.query("DELETE FROM chunks WHERE owner_id=$1 AND document_id=$2 AND version=$3", [owner,id,expectedVersion]);
      await client.query("DELETE FROM ingestion_jobs WHERE owner_id=$1 AND document_id=$2 AND version=$3", [owner,id,expectedVersion]);
      await client.query("DELETE FROM document_files WHERE owner_id=$1 AND document_id=$2 AND version=$3", [owner,id,expectedVersion]);
      const { rows: [document] } = await client.query<DocumentInfo>(`
        UPDATE documents SET version=version+1,name=$3,mime=$4,size_bytes=$5,sha256=$6,status='queued',
          page_count=NULL,warnings='[]',error_code=NULL,updated_at=now()
        WHERE owner_id=$1 AND id=$2 RETURNING ${projection}`, [owner,id,file.name,file.mime,file.size,file.hash]);
      if (!document) throw new Error("Document replacement failed");
      await client.query("INSERT INTO document_files VALUES ($1,$2,$3,$4)", [owner,id,document.version,file.bytes]);
      await client.query("INSERT INTO ingestion_jobs(owner_id,document_id,version) VALUES ($1,$2,$3)", [owner,id,document.version]);
      const corpusRevision = await invalidateCorpus(client, owner);
      return { document, corpusRevision };
    });
    res.status(202).json(result);
  });

  router.delete("/:id", async (req,res) => {
    const expectedVersion = z.coerce.number().pipe(versionNumber).parse(req.query.expectedVersion);
    const id = uuid.parse(req.params.id);
    const owner = signedIn(res).id;
    const corpusRevision = await transaction(db, async (client) => {
      await ownerRevision(client, owner);
      const { rows: [document] } = await client.query<{ version: number }>(
        "SELECT version FROM documents WHERE owner_id=$1 AND id=$2 FOR UPDATE", [owner,id]);
      if (!document) throw missing();
      if (document.version !== expectedVersion) throw versionMismatch();
      await client.query("DELETE FROM documents WHERE owner_id=$1 AND id=$2 AND version=$3", [owner,id,expectedVersion]);
      return invalidateCorpus(client, owner);
    });
    res.json({ corpusRevision });
  });
  return router;
}
