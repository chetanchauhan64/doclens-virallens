import { z } from "zod";

export const uuid = z.uuid();
export const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(10).max(128),
});
export const versionNumber = z.number().int().positive().max(2147483647);
export const versionInput = z.strictObject({ expectedVersion: versionNumber });
export const revisionNumber = z.number().int().nonnegative();
export const questionInput = z.strictObject({
  question: z.string().trim().min(1).max(2000).refine((value) => !value.includes("\0")),
  corpusRevision: revisionNumber,
  documentIds: z.array(uuid).min(1).max(25).refine((ids) => new Set(ids).size === ids.length).optional(),
});

const noteText = (max: number) => z.string().trim().min(1).max(max).refine((value) => !value.includes("\0"));
export const noteInput = z.strictObject({ title: noteText(120), body: noteText(4000), corpusRevision: revisionNumber });
export const notePinInput = z.strictObject({ messageId: uuid, corpusRevision: revisionNumber });

export type Note = {
  id: string; messageId: string | null; chatId: string | null; title: string; preview: string; updatedAt: string;
};
export type NoteList = { notes: Note[]; corpusRevision: number };

export type User = { id: string; email: string; corpusRevision: number };
export type DocumentStatus = "queued" | "processing" | "ready" | "failed";
export type DocumentInfo = {
  id: string; name: string; mime: "application/pdf" | "text/plain"; sizeBytes: number;
  version: number; status: DocumentStatus; pageCount: number | null; warnings: string[];
  errorCode: string | null; createdAt: string; updatedAt: string;
};
export type Library = { documents: DocumentInfo[]; corpusRevision: number };
export type Chat = { id: string; title: string; updatedAt: string };
export type ChatList = { chats: Chat[]; corpusRevision: number };
export type Locator = { page: number } | { lineStart: number; lineEnd: number };
export type Source = Locator & {
  number: number; chunkId: string; documentId: string; filename: string; version: number; quote: string;
};
export type AnswerBody = {
  status: "answered" | "partial" | "insufficient_evidence";
  claims: { text: string; citations: number[] }[];
  explanation: string | null;
};
export type Answer = AnswerBody & { messageId: string; corpusRevision: number; sources: Source[] };
export type Message = { id: string; role: "user"; question: string } | ({ id: string; role: "assistant" } & Answer);
export type Conversation = { chat: Chat; corpusRevision: number; messages: Message[] };

export const ingestionErrors: Record<string, string> = {
  PDF_CORRUPT: "This PDF could not be read. Export a fresh copy and try again.",
  PDF_ENCRYPTED: "This PDF is password-protected. Upload an unlocked copy.",
  PDF_TOO_MANY_PAGES: "This PDF exceeds the configured page limit.",
  NO_TEXT: "No searchable text was found. Upload a text-based PDF or UTF-8 text file.",
  TEXT_LIMIT: "The extracted text exceeds the indexing limit. Split the file and try again.",
  PARSER_TIMEOUT: "Text extraction exceeded the processing limit. Try splitting the file.",
  AI_QUOTA: "The AI provider project has reached a quota or spending limit. Check its credits and limits, then retry indexing.",
  AI_ACCESS: "The AI provider project could not access the embedding model. Check its key and model permissions, then retry.",
  AI_INPUT_LIMIT: "A text section exceeds the AI provider’s input limit. Split the document and upload the sections separately.",
  EMBEDDING_UNAVAILABLE: "The embedding service could not index this file. Check the provider configuration or retry.",
  WORKER_INTERRUPTED: "Indexing was interrupted. Retry this document.",
  INDEXING_FAILED: "Indexing did not finish. Try again or replace the file.",
};
