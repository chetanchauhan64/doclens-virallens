import { sqlVector } from "@doclens/core/ai";
import type { Database } from "@doclens/core/db";
import type { Locator, Source } from "@doclens/shared";

export type Chunk = {
  id: string; document_id: string; filename: string; version: number; text: string;
  page_number: number | null; line_start: number | null; line_end: number | null;
  token_count: number;
};
export type Evidence = Chunk & { sourceId: string };
export type SourceRef = { chunkId: string; number: number; start: number; end: number };
const commonWords = new Set("about according across all also and are can could compared did does explain find for from give how into its may much our per please provide say should some tell than that the their there these they this those use was were what when where which who will with would you your".split(" "));

export function retrievalTerms(question: string, prior: string[]) {
  const followUp = /\b(it|its|they|them|their|that|those|there|same|also)\b/i.test(question)
    || (question.split(/\s+/).length < 5 && !/[\d]/.test(question));
  const query = followUp ? [question, ...prior] : [question];
  const tokens = [...new Set(query.join(" ").toLowerCase().match(/[\p{L}\p{N}]{2,45}/gu) ?? [])]
    .filter((token) => !commonWords.has(token)).slice(0, 26);
  return { lexical: tokens.join(" OR "), semantic: followUp && prior.length ? question + "\nEarlier questions:\n" + prior.join("\n") : question };
}

export async function retrieve(db: Database, owner: string, revision: number, documents: string[], vector: number[], lexical: string) {
  const { rows } = await db.query<Chunk>(`
    WITH
      vector_top AS (
        SELECT c.id, c.embedding <=> $4::vector AS distance
        FROM chunks c JOIN documents d ON (d.owner_id,d.id,d.version)=(c.owner_id,c.document_id,c.version)
        JOIN users u ON u.id=d.owner_id AND u.corpus_revision=$2
        WHERE c.owner_id=$1 AND d.status='ready' AND d.id=ANY($3::uuid[])
        ORDER BY distance, c.id LIMIT 20
      ),
      words AS (SELECT websearch_to_tsquery('simple', $5) AS query),
      lexical_top AS (
        SELECT c.id, ts_rank_cd(c.search_tsv, words.query, 32) AS rank
        FROM chunks c JOIN documents d ON (d.owner_id,d.id,d.version)=(c.owner_id,c.document_id,c.version)
        JOIN users u ON u.id=d.owner_id AND u.corpus_revision=$2
        CROSS JOIN words
        WHERE c.owner_id=$1 AND d.status='ready' AND d.id=ANY($3::uuid[]) AND c.search_tsv @@ words.query
        ORDER BY rank DESC,c.id LIMIT 20
      ),
      fused AS (
        SELECT coalesce(v.id,l.id) AS id, coalesce(v.score,0)+coalesce(l.score,0) AS score
        FROM (SELECT id,distance,1.0/(60+row_number() OVER (ORDER BY distance,id)) AS score FROM vector_top) v
        FULL JOIN (SELECT id,1.0/(60+row_number() OVER (ORDER BY rank DESC,id)) AS score FROM lexical_top) l USING (id)
        WHERE l.id IS NOT NULL OR v.distance <= 0.72
      )
    SELECT c.id,c.document_id,d.name AS filename,c.version,c.text,c.page_number,c.line_start,c.line_end,c.token_count
    FROM fused f JOIN chunks c ON c.id=f.id
    JOIN documents d ON (d.owner_id,d.id,d.version)=(c.owner_id,c.document_id,c.version)
    WHERE c.owner_id=$1 AND d.status='ready' AND d.id=ANY($3::uuid[])
    ORDER BY f.score DESC,c.id
  `, [owner,revision,documents,sqlVector(vector),lexical]);

  // Prefer topical matches while leaving room for another document on comparisons.
  const chosen: Evidence[] = [];
  let tokens = 0;
  const perDocument = new Map<string, number>();
  const seenText = new Set<string>();
  for (const sectionLimit of [3, 8]) {
    for (const row of rows) {
      const sameText = row.document_id + "\0" + row.text;
      if (chosen.length >= 8 || tokens + row.token_count > 6000 || seenText.has(sameText)
        || (perDocument.get(row.document_id) ?? 0) >= sectionLimit) continue;
      tokens += row.token_count;
      perDocument.set(row.document_id, (perDocument.get(row.document_id) ?? 0) + 1);
      seenText.add(sameText);
      chosen.push({ ...row, sourceId: "S" + (chosen.length + 1) });
    }
  }
  return chosen;
}

const lines = (value: string) => value.split("\n").length - 1;

export function locator(chunk: Chunk, start = 0, end = chunk.text.length): Locator {
  if (chunk.page_number !== null) return { page: chunk.page_number };
  const base = chunk.line_start!;
  return { lineStart: base + lines(chunk.text.slice(0, start)), lineEnd: Math.min(chunk.line_end!, base + lines(chunk.text.slice(0, end))) };
}

export function materialize(chunk: Chunk, ref: SourceRef): Source {
  return {
    ...locator(chunk, ref.start, ref.end), number: ref.number, chunkId: chunk.id,
    documentId: chunk.document_id, filename: chunk.filename, version: chunk.version,
    quote: chunk.text.slice(ref.start, ref.end),
  };
}
