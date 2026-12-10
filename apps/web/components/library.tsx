"use client";

import { useState } from "react";
import { ChevronDown, Download, FileText, FolderOpen, History, LockKeyhole, Plus, RotateCw, Search, Trash2, Upload } from "lucide-react";
import { ingestionErrors, type Chat, type DocumentInfo } from "@doclens/shared";

export const fileUrl = (item: { documentId: string; version: number }) =>
  "/api/v1/documents/" + item.documentId + "/file?expectedVersion=" + item.version;

type LibraryProps = {
  documents: DocumentInfo[]; chats: Chat[]; chatId: string | null; selection: string[] | null;
  onToggle: (id: string) => void; onAll: (enabled: boolean) => void; onChat: (id: string | null) => void;
  onUpload: () => void; onRetry: (doc: DocumentInfo) => void; onReplace: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void; onDeleteChat: (id: string) => void;
};
const sizeLabel = (size: number) => size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + " MB" : Math.max(1, Math.round(size / 1024)) + " KB";
const timeLabel = (date: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(date));

export function LibraryPanel(props: LibraryProps) {
  const { documents, chats, selection } = props;
  const [tab, setTab] = useState<"library" | "chats">("library");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const visible = documents.filter((doc) => doc.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="library-content">
    <div className="library-tabs" aria-label="Sidebar views">
      <button type="button" aria-pressed={tab === "library"} onClick={() => setTab("library")}><FolderOpen size={16} /> Sources</button>
      <button type="button" aria-pressed={tab === "chats"} onClick={() => setTab("chats")}><History size={16} /> History</button>
    </div>
    {tab === "library" ? <>
      <button type="button" className="secondary add-source" aria-label="Upload document" onClick={props.onUpload}><Plus size={18} /> Add source</button>
      {documents.length > 0 && <>
        <label className="search"><Search size={16} /><input aria-label="Search documents" placeholder="Search documents" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label className="selection-row"><span>Select all ready sources</span><input type="checkbox"
          checked={selection === null || documents.filter((doc) => doc.status === "ready").every((doc) => selection.includes(doc.id))}
          disabled={!documents.some((doc) => doc.status === "ready")} onChange={(event) => props.onAll(event.target.checked)} /></label>
      </>}
      <div className="library-items">
        {!visible.length && <div className="library-empty"><FileText size={23} /><p>{documents.length ? "No matching documents" : "Your library is empty"}</p>{!documents.length && <span>Upload a PDF or text file to get started.</span>}</div>}
        {visible.map((doc) => <div key={doc.id} className="file-row">
          <div className="file-top">
            <span className={"file-icon " + (doc.mime === "application/pdf" ? "file-pdf" : "file-txt")}><FileText size={17} /></span>
            <div className="file-name"><strong title={doc.name}>{doc.name}</strong><span>{doc.mime === "application/pdf" ? "PDF" : "TXT"} · v{doc.version} · {sizeLabel(doc.sizeBytes)}</span></div>
            <input type="checkbox" aria-label={"Use " + doc.name} disabled={doc.status !== "ready"}
              checked={doc.status === "ready" && (selection === null || selection.includes(doc.id))} onChange={() => props.onToggle(doc.id)} />
            <button type="button" className="icon-button" aria-label={"Actions for " + doc.name} aria-expanded={expanded === doc.id}
              onClick={() => setExpanded(expanded === doc.id ? null : doc.id)}><ChevronDown size={16} /></button>
          </div>
          <div className="file-state"><span className={"status status-" + doc.status}>{doc.status}</span>{doc.pageCount && <span>{doc.pageCount} {doc.pageCount === 1 ? "page" : "pages"}</span>}</div>
          {doc.errorCode && <p className="file-feedback error">{ingestionErrors[doc.errorCode] ?? ingestionErrors.INDEXING_FAILED}</p>}
          {doc.warnings.map((warning) => <p className="file-feedback" key={warning}>{warning}</p>)}
          {expanded === doc.id && <div className="file-actions">
            <small>Added {timeLabel(doc.createdAt)}</small>
            <a href={fileUrl({ documentId: doc.id, version: doc.version })}><Download size={15} /> Download</a>
            <button type="button" onClick={() => props.onReplace(doc)}><Upload size={15} /> Replace</button>
            {doc.status === "failed" && <button type="button" onClick={() => props.onRetry(doc)}><RotateCw size={15} /> Retry indexing</button>}
            <button type="button" className="error" onClick={() => props.onDelete(doc)}><Trash2 size={15} /> Delete document</button>
          </div>}
        </div>)}
      </div>
    </> : <>
      <div className="library-heading"><h2>Recent chats</h2><button type="button" className="icon-button" title="New chat" aria-label="Start new chat" onClick={() => props.onChat(null)}><Plus size={20} /></button></div>
      <div className="library-items">
        {!chats.length && <div className="library-empty"><History size={22} /><p>No chats yet</p><span>Your conversations appear here.</span></div>}
        {chats.map((chat) => <div className={"chat-row" + (props.chatId === chat.id ? " selected" : "")} key={chat.id}>
          <button type="button" aria-current={props.chatId === chat.id ? "true" : undefined} title={chat.title} onClick={() => props.onChat(chat.id)}>{chat.title}</button>
          <button type="button" className="icon-button" aria-label={"Delete chat " + chat.title} onClick={() => props.onDeleteChat(chat.id)}><Trash2 size={15} /></button>
        </div>)}
      </div>
    </>}
    <footer className="library-footer"><span>{documents.length} {documents.length === 1 ? "source" : "sources"}</span>
      <span><LockKeyhole size={13} /> Private to your workspace</span></footer>
  </div>;
}
