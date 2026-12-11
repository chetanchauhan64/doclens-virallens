import { Router } from "express";
import { z } from "zod";
import { questionInput, uuid, type Answer, type AnswerBody, type Chat, type ChatList, type Conversation, type Message } from "@doclens/shared";
import { ProviderError, retryProvider, type Ai } from "@doclens/core/ai";
import { ownerRevision, transaction, type Database } from "@doclens/core/db";
import { ApiError, limit, missing, requireJson, signedIn, staleCorpus, unauthorized } from "../middleware/http.js";
import { ground, insufficient, isControlRequest } from "../services/grounding.js";
import { materialize, retrievalTerms, retrieve, type Chunk, type Evidence, type SourceRef } from "../services/retrieval.js";

const details = `c.id,c.title,c.updated_at AS "updatedAt"`;
const chunkFields = `c.id,c.document_id,d.name AS filename,c.version,c.text,c.page_number,c.line_start,c.line_end,c.token_count`;
const chunkJoin = `FROM chunks c JOIN documents d ON (d.owner_id,d.id,d.version)=(c.owner_id,c.document_id,c.version)`;
const answerTimedOut = () => new ApiError(503, "AI_UNAVAILABLE", "The answer took too long. Your question is still available to retry.");
type MessageRow = { id: string; role: "user" | "assistant"; content: string | AnswerBody; source_refs: SourceRef[] };

export function chatRoutes(db: Database, ai: Ai, embeddingModel: string) {
  const router = Router();
  const active = new Set<string>();
  const askLimit = limit(10, 60_000, (_req, res) => signedIn(res).id);

  router.get("/", async (_req,res) => {
    const owner = signedIn(res).id;
    const { rows: [row] } = await db.query<{ corpus_revision: string; chats: Chat[] }>(`
      SELECT u.corpus_revision, (SELECT coalesce(jsonb_agg(to_jsonb(list)), '[]')
      FROM (SELECT ${details} FROM chats c WHERE c.owner_id=u.id AND c.corpus_revision=u.corpus_revision
      ORDER BY c.updated_at DESC,c.id) list) AS chats FROM users u WHERE u.id=$1`, [owner]);
    if (!row) throw unauthorized();
    res.json({ chats: row.chats, corpusRevision: Number(row.corpus_revision) } satisfies ChatList);
  });

  router.post("/", requireJson, async (req,res) => {
    z.strictObject({}).parse(req.body);
    const owner = signedIn(res).id;
    const result = await transaction(db, async (client) => {
      const corpusRevision = await ownerRevision(client, owner);
      const { rows: [quota] } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM chats WHERE owner_id=$1", [owner]);
      if ((quota?.count ?? 0) >= 100) throw new ApiError(422, "CHAT_LIMIT", "Delete an older chat to start a new one.");
      const { rows: [chat] } = await client.query<Chat>(
        `INSERT INTO chats AS c(owner_id,corpus_revision) VALUES ($1,$2) RETURNING ${details}`, [owner,corpusRevision]);
      if (!chat) throw new Error("Chat insert failed");
      return { ...chat, corpusRevision };
    });
    res.status(201).json(result);
  });

  router.get("/:id", async (req,res) => {
    const owner = signedIn(res).id;
    const id = uuid.parse(req.params.id);
    const result = await transaction(db, async (client): Promise<Conversation> => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const { rows: [snapshot] } = await client.query<Chat & { corpus_revision: string }>(`
        SELECT ${details},c.corpus_revision FROM chats c JOIN users u ON u.id=c.owner_id AND u.corpus_revision=c.corpus_revision
        WHERE c.owner_id=$1 AND c.id=$2`, [owner,id]);
      if (!snapshot) throw missing();
      const { corpus_revision, ...chat } = snapshot;
      const revision = Number(corpus_revision);
      const { rows } = await client.query<MessageRow>(
        "SELECT id,role,content,source_refs FROM messages WHERE owner_id=$1 AND chat_id=$2 ORDER BY sequence", [owner,id]);
      const sourceIds = [...new Set(rows.flatMap((row) => row.source_refs.map((ref) => ref.chunkId)))];
      const { rows: chunks } = sourceIds.length ? await client.query<Chunk>(`SELECT ${chunkFields} ${chunkJoin}
        WHERE c.owner_id=$1 AND d.status='ready' AND c.id=ANY($2::uuid[])`, [owner,sourceIds]) : { rows: [] };
      const byId = new Map(chunks.map((item) => [item.id,item]));
      const messages = rows.map((row): Message => {
        if (row.role === "user") return { id: row.id, role: "user", question: row.content as string };
        const sources = row.source_refs.map((ref) => {
          const chunk = byId.get(ref.chunkId);
          if (!chunk) throw staleCorpus(revision);
          return materialize(chunk, ref);
        });
        return { ...(row.content as AnswerBody), id: row.id, messageId: row.id, role: "assistant", corpusRevision: revision, sources };
      });
      return { chat, corpusRevision: revision, messages };
    });
    res.json(result);
  });

  router.delete("/:id", async (req,res) => {
    const owner = signedIn(res).id;
    const id = uuid.parse(req.params.id);
    await transaction(db, async (client) => {
      const revision = await ownerRevision(client, owner);
      const deleted = await client.query("DELETE FROM chats WHERE owner_id=$1 AND id=$2 AND corpus_revision=$3", [owner,id,revision]);
      if (!deleted.rowCount) throw missing();
    });
    res.status(204).end();
  });

  router.post("/:id/messages", requireJson, askLimit, async (req,res) => {
    const { id: owner, sessionId } = signedIn(res);
    const id = uuid.parse(req.params.id);
    const input = questionInput.parse(req.body);
    if (active.has(owner)) throw new ApiError(409, "CHAT_IN_PROGRESS", "Wait for your current answer.");
    active.add(owner);
    const disconnected = new AbortController();
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(65000)]);
    const close = () => { if (!res.writableEnded) disconnected.abort(); };
    res.once("close", close);
    try {
      const snapshot = await transaction(db, async (client) => {
        const revision = await ownerRevision(client, owner);
        if (revision !== input.corpusRevision) throw staleCorpus(revision);
        const owned = await client.query("SELECT 1 FROM chats WHERE owner_id=$1 AND id=$2 AND corpus_revision=$3", [owner,id,revision]);
        if (!owned.rowCount) throw missing();
        const selected = await client.query<{ id: string; status: string }>(`
          SELECT id,status FROM documents WHERE owner_id=$1 AND ($2::uuid[] IS NULL AND status='ready' OR id=ANY($2::uuid[]))
          ORDER BY id`, [owner,input.documentIds ?? null]);
        if (input.documentIds && selected.rows.length !== input.documentIds.length) throw missing();
        if (selected.rows.some((row) => row.status !== "ready")) throw new ApiError(409, "DOCUMENT_NOT_READY", "Wait for your selected documents to finish indexing.");
        if (!selected.rowCount) throw new ApiError(409, "NO_READY_DOCUMENTS", "Upload a document and wait until it is ready before asking a question.");
        const { rows: [quota] } = await client.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM messages WHERE owner_id=$1 AND chat_id=$2", [owner,id]);
        if ((quota?.count ?? 0) >= 200) throw new ApiError(422, "MESSAGE_LIMIT", "This chat has reached its limit. Start a new chat.");
        const prior = await client.query<{ content: string }>(
          "SELECT content FROM messages WHERE owner_id=$1 AND chat_id=$2 AND role='user' ORDER BY sequence DESC LIMIT 2", [owner,id]);
        return { revision, documents: selected.rows.map((row) => row.id), prior: prior.rows.map((row) => row.content.slice(0,500)).reverse() };
      });
      const terms = retrievalTerms(input.question, snapshot.prior);
      let evidence: Evidence[] = [];
      let result = insufficient();
      if (!isControlRequest(input.question)) {
        try {
          const profile = await db.query("SELECT 1 FROM embedding_profile WHERE model=$1 AND dimensions=1536", [embeddingModel]);
          if (!profile.rowCount) throw new ApiError(503, "MODEL_MISMATCH", "Restart the API with the database’s configured embedding model.");
          const [vector] = await retryProvider(() => ai.embed([terms.semantic], signal, "query"), signal);
          evidence = await retrieve(db, owner, snapshot.revision, snapshot.documents, vector!, terms.lexical);
          result = await ground(ai, input.question, snapshot.prior, evidence, signal);
        } catch (error) {
          if (disconnected.signal.aborted) return;
          const { rows: [current] } = await db.query<{ corpus_revision: string }>("SELECT corpus_revision FROM users WHERE id=$1", [owner]);
          if (current && Number(current.corpus_revision) !== snapshot.revision) throw staleCorpus(Number(current.corpus_revision));
          if (signal.aborted) throw answerTimedOut();
          if (error instanceof ApiError) throw error;
          if (error instanceof ProviderError) throw new ApiError(503, error.code, error.message);
          throw new ApiError(503, "AI_UNAVAILABLE", "The answer service could not finish. Please retry.");
        }
      }
      if (disconnected.signal.aborted) return;
      if (signal.aborted) throw answerTimedOut();
      const answer = await transaction(db, async (client): Promise<Answer> => {
        const revision = await ownerRevision(client, owner);
        if (revision !== snapshot.revision) throw staleCorpus(revision);
        const session = await client.query("SELECT 1 FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>now()", [sessionId,owner]);
        if (!session.rowCount) throw unauthorized();
        const updated = await client.query(`UPDATE chats SET title=CASE WHEN title='New chat' THEN $4 ELSE title END, updated_at=now()
          WHERE owner_id=$1 AND id=$2 AND corpus_revision=$3`, [owner,id,revision,Array.from(input.question).slice(0,72).join("")]);
        if (!updated.rowCount) throw missing();
        const { refs, ...body } = result;
        const ids = [...new Set(refs.map((ref) => ref.chunkId))];
        const { rows: chunks } = ids.length ? await client.query<Chunk>(`SELECT ${chunkFields} ${chunkJoin}
          WHERE c.owner_id=$1 AND d.status='ready' AND c.id=ANY($2::uuid[]) AND c.document_id=ANY($3::uuid[])`,
          [owner,ids,snapshot.documents]) : { rows: [] };
        const current = new Map(chunks.map((row) => [row.id,row]));
        const sources = refs.map((ref) => {
          const chunk = current.get(ref.chunkId);
          if (!chunk) throw staleCorpus(revision);
          return materialize(chunk,ref);
        });
        await client.query("INSERT INTO messages(owner_id,chat_id,role,content) VALUES ($1,$2,'user',$3)",
          [owner,id,JSON.stringify(input.question)]);
        const { rows: [row] } = await client.query<{ id: string }>(`
          INSERT INTO messages(owner_id,chat_id,role,content,source_refs) VALUES ($1,$2,'assistant',$3,$4) RETURNING id`,
        [owner,id,JSON.stringify(body),JSON.stringify(refs)]);
        if (!row) throw new Error("Message insert failed");
        return { ...body, sources, messageId: row.id, corpusRevision: revision };
      });
      res.json(answer);
    } finally {
      res.off("close", close);
      active.delete(owner);
    }
  });
  return router;
}

export function sourceRoutes(db: Database) {
  const router = Router();
  router.get("/:chunkId", async (req,res) => {
    const { rows: [chunk] } = await db.query<Chunk>(`SELECT ${chunkFields} ${chunkJoin}
      WHERE c.owner_id=$1 AND c.id=$2 AND d.status='ready'`, [signedIn(res).id,uuid.parse(req.params.chunkId)]);
    if (!chunk) throw missing();
    const { number: _number, ...source } = materialize(chunk, { chunkId: chunk.id, number: 0, start: 0, end: chunk.text.length });
    void _number;
    res.json(source);
  });
  return router;
}
