"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownToLine, ArrowUp, BookOpen, FileText, FolderOpen, LoaderCircle, LogOut, MessageSquarePlus, Plus, ScanText, ShieldCheck, Upload, X,
} from "lucide-react";
import type { Answer, Chat, ChatList, Conversation, DocumentInfo, Library, Message, Source, User } from "@doclens/shared";
import { api, ApiFailure } from "../lib/api";
import { transfer, type Uploaded } from "../lib/upload";
import { Brand } from "./brand";
import { LibraryPanel, fileUrl } from "./library";
import { Panel } from "./panel";

type Action = { kind: "upload"; document: DocumentInfo | null } | { kind: "delete"; document: DocumentInfo } | { kind: "delete-chat"; id: string };

const starters = ["Summarize the key points", "What deadlines are mentioned?", "Which terms should I review?"];
const message = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const spot = (source: Source) => "page" in source ? "Page " + source.page :
  source.lineStart === source.lineEnd ? "Line " + source.lineStart : "Lines " + source.lineStart + "–" + source.lineEnd;
const currentChat = () => new URLSearchParams(window.location.search).get("chat");

const narrowQuery = "(max-width: 850px)";
function subscribeToWidth(change: () => void) {
  const query = window.matchMedia(narrowQuery);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
const isNarrow = () => window.matchMedia(narrowQuery).matches;
const isWideServer = () => false;

export function Workspace({ user }: { user: User }) {
  const search = useSearchParams();
  const narrow = useSyncExternalStore(subscribeToWidth, isNarrow, isWideServer);
  const chatId = search.get("chat");
  const [library, setLibrary] = useState<Library>({ documents: [], corpusRevision: user.corpusRevision });
  const [chats, setChats] = useState<Chat[]>([]);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [context, setContext] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const revision = useRef(user.corpusRevision);
  const pollBackoff = useRef(0);
  const syncFlight = useRef<Promise<void> | null>(null);
  const libraryEpoch = useRef(0);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const sourceTrigger = useRef<HTMLButtonElement | null>(null);
  const sourceClose = useRef<HTMLButtonElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const asking = useRef(false);

  const selectChat = useCallback((id: string | null, replace = false) => {
    window.history[replace ? "replaceState" : "pushState"](null, "", id ? "/app?chat=" + encodeURIComponent(id) : "/app");
    setConversation(null);
    setSource(null);
    setContext("");
    setError("");
  }, []);

  const invalidate = useCallback((next: number) => {
    if (next <= revision.current) return;
    revision.current = next;
    selectChat(null, true);
    setChats([]);
    setNotice("Your library changed. Previous chats and citations were cleared.");
    setLibrary((current) => ({ ...current, corpusRevision: next }));
  }, [selectChat]);

  const signedOut = useCallback(() => {
    revision.current = Number.MAX_SAFE_INTEGER;
    setConversation(null);
    setSource(null);
    setChats([]);
    setLibrary({ documents: [], corpusRevision: revision.current });
    window.location.replace("/login");
  }, []);

  const sync = useCallback(() => {
    if (syncFlight.current) return syncFlight.current;
    const epoch = libraryEpoch.current;
    const work = (async () => {
      try {
        const [docs, history] = await Promise.all([api<Library>("/documents"), api<ChatList>("/chats")]);
        if (epoch !== libraryEpoch.current) return;
        invalidate(Math.max(docs.corpusRevision, history.corpusRevision));
        if (docs.corpusRevision === revision.current) {
          setLibrary(docs);
          setSelection((current) => current?.filter((id) => docs.documents.some((doc) => doc.id === id && doc.status === "ready")) ?? null);
        }
        if (history.corpusRevision === revision.current) setChats(history.chats);
        setLibraryError("");
        pollBackoff.current = 0;
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 401) signedOut();
        else {
          pollBackoff.current = Math.min(pollBackoff.current + 1, 3);
          setLibraryError("Could not refresh your library. Retrying automatically.");
        }
      } finally {
        syncFlight.current = null;
      }
    })();
    syncFlight.current = work;
    return work;
  }, [invalidate, signedOut]);

  const indexing = library.documents.some(({ status }) => status === "queued" || status === "processing");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stop = false;
    async function poll() {
      await sync();
      if (!stop) timer = setTimeout(poll, (indexing ? 2500 : 10000) * 2 ** pollBackoff.current);
    }
    function focus() { if (!document.hidden) void sync(); }
    const updates = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("doclens-session");
    if (updates) {
      updates.onmessage = (event) => {
        if (event.data?.type === "logout") signedOut();
        else if (event.data?.type === "library") void sync();
      };
      channel.current = updates;
    }
    void poll();
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("pageshow", focus);
    return () => {
      stop = true;
      clearTimeout(timer);
      updates?.close();
      channel.current = null;
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      window.removeEventListener("pageshow", focus);
    };
  }, [sync, indexing, signedOut]);

  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    void api<Conversation>("/chats/" + encodeURIComponent(chatId)).then((result) => {
      if (cancelled || currentChat() !== chatId || result.corpusRevision < revision.current) return;
      if (result.corpusRevision > revision.current) { invalidate(result.corpusRevision); return; }
      setConversation(result);
    }, (error: unknown) => {
      if (cancelled) return;
      if (error instanceof ApiFailure && error.status === 401) signedOut();
      else if (error instanceof ApiFailure && (error.status === 404 || error.status === 422)) {
        selectChat(null, true);
        setNotice("This chat is unavailable.");
      } else setError(message(error));
    });
    return () => { cancelled = true; };
  }, [chatId, invalidate, selectChat, signedOut]);

  const visibleChat = conversation?.chat.id === chatId && conversation.corpusRevision === library.corpusRevision ? conversation : null;
  const allMessages = visibleChat?.messages ?? [];
  useEffect(() => { if (pending || allMessages.length) messagesEnd.current?.scrollIntoView({ block: "nearest" }); }, [pending, allMessages.length]);

  function report(caught: unknown, local = false) {
    if (caught instanceof ApiFailure) {
      if (caught.status === 401) { signedOut(); return; }
      if (caught.corpusRevision !== undefined) invalidate(caught.corpusRevision);
      if (caught.status === 409 || caught.status === 404) void sync();
    }
    (local ? setActionError : setError)(message(caught));
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || asking.current || !selectedCount) return;
    setError("");
    setNotice("");
    setPending(text);
    asking.current = true;
    let id = chatId;
    const askedRevision = revision.current;
    try {
      if (!id) {
        const created = await api<Chat & { corpusRevision: number }>("/chats", "POST", {});
        if (created.corpusRevision !== askedRevision) {
          invalidate(created.corpusRevision);
          throw new Error("Your library changed. Review the selected documents and try again.");
        }
        id = created.id;
        selectChat(id);
      }
      const answer = await api<Answer>("/chats/" + id + "/messages", "POST", {
        question: text, corpusRevision: askedRevision, ...(selection === null ? {} : { documentIds: selection }),
      });
      if (answer.corpusRevision !== revision.current || currentChat() !== id) return;
      const loaded = await api<Conversation>("/chats/" + id);
      if (loaded.corpusRevision === revision.current && currentChat() === id) {
        setConversation(loaded);
        setQuestion((draft) => draft.trim() === text ? "" : draft);
      }
      await sync();
    } catch (caught) {
      report(caught);
    } finally {
      asking.current = false;
      setPending("");
    }
  }

  function inspect(cited: Source, trigger: HTMLButtonElement) {
    setContext("");
    sourceTrigger.current = trigger;
    setSource(cited);
  }

  function closeSource() {
    setSource(null);
    setContext("");
    requestAnimationFrame(() => sourceTrigger.current?.focus());
  }

  useEffect(() => {
    if (!source || narrow) return;
    sourceClose.current?.focus();
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeSource();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [source, narrow]);

  async function sourceContext() {
    if (!source) return;
    const at = revision.current;
    try {
      const fresh = await api<Omit<Source, "number">>("/sources/" + source.chunkId);
      if (at === revision.current) setContext(fresh.quote);
    } catch (caught) { report(caught); }
  }

  function show(action: Action) {
    setFile(null);
    setActionError("");
    setProgress(null);
    setAction(action);
    setLibraryOpen(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || working || action.kind === "upload" && !file) return;
    setWorking(true);
    setActionError("");
    try {
      if (action.kind === "upload" && file) {
        const result: Uploaded = await transfer(file, action.document, setProgress);
        libraryEpoch.current++;
        invalidate(result.corpusRevision);
        setLibrary((current) => current.corpusRevision > result.corpusRevision ? current : {
          corpusRevision: result.corpusRevision,
          documents: [result.document, ...current.documents.filter((doc) => doc.id !== result.document.id)],
        });
        setNotice(action.document ? "Replacement received. The previous version and chats were removed." : "Upload received. DocLens is indexing your document.");
      } else if (action.kind === "delete") {
        const result = await api<{ corpusRevision: number }>("/documents/" + action.document.id + "?expectedVersion=" + action.document.version, "DELETE");
        libraryEpoch.current++;
        invalidate(result.corpusRevision);
        setLibrary((current) => ({
          ...current, documents: current.documents.filter((doc) => doc.id !== action.document.id),
        }));
        setNotice("Document and previous chats deleted.");
      } else if (action.kind === "delete-chat") {
        await api("/chats/" + action.id, "DELETE");
        if (currentChat() === action.id) selectChat(null, true);
      }
      setAction(null);
      channel.current?.postMessage({ type: "library" });
      await syncFlight.current;
      await sync();
    } catch (caught) { report(caught, true); }
    finally { setWorking(false); }
  }

  async function retry(item: DocumentInfo) {
    try {
      await api("/documents/" + item.id + "/retry", "POST", { expectedVersion: item.version });
      await sync();
    } catch (caught) { report(caught); }
  }

  async function logout() {
    try {
      await api("/auth/logout", "POST");
      channel.current?.postMessage({ type: "logout" });
      signedOut();
    } catch (caught) { report(caught); }
  }

  function toggle(id: string) {
    const ready = library.documents.filter((doc) => doc.status === "ready").map((doc) => doc.id);
    setSelection((value) => {
      const previous = value ?? ready;
      return previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id];
    });
  }

  const readyCount = library.documents.filter((doc) => doc.status === "ready").length;
  const selectedCount = selection?.length ?? readyCount;
  const libraryProps = {
    documents: library.documents, chats, chatId, selection, onToggle: toggle, onAll: () => setSelection(null),
    onChat: (id: string | null) => { if (asking.current) return; selectChat(id); setQuestion(""); setLibraryOpen(false); },
    onUpload: () => show({ kind: "upload", document: null }), onRetry: retry,
    onReplace: (document: DocumentInfo) => show({ kind: "upload", document }),
    onDelete: (document: DocumentInfo) => show({ kind: "delete", document }),
    onDeleteChat: (id: string) => show({ kind: "delete-chat", id }),
  };
  const sourceBody = source && <>
    <div className="source-file"><span><FileText size={21} /></span><div><strong>{source.filename}</strong><p>Version {source.version} · {spot(source)}</p></div></div>
    <h3>Cited passage</h3>
    <blockquote>{source.quote}</blockquote>
    {context ? <details open><summary>Retrieved context</summary><pre>{context}</pre></details> :
      <button className="text-button" type="button" onClick={() => void sourceContext()}>Show retrieved context</button>}
    <a className="secondary source-download" href={fileUrl(source)}><ArrowDownToLine size={16} /> Download original</a>
  </>;
  const title = action?.kind === "delete" ? "Delete document?" : action?.kind === "delete-chat" ? "Delete chat?" :
    action?.document ? "Replace document" : "Upload document";

  return <div className="workspace">
    <header className="workspace-header">
      <div className="header-brand"><button type="button" className="icon-button mobile-library" aria-label="Open library" onClick={() => setLibraryOpen(true)}><FolderOpen size={21} /></button><Brand href="/app" /></div>
      <div className="header-user"><span title={user.email}>{user.email}</span><button type="button" className="icon-button" title="Sign out" aria-label="Sign out" onClick={() => void logout()}><LogOut size={18} /></button></div>
    </header>
    <div className="workspace-grid" data-source={Boolean(source)}>
      <aside className="sidebar" aria-label="Workspace library"><LibraryPanel {...libraryProps} /></aside>
      <main className="conversation" id="main-content">
        <div className="conversation-top"><div><MessageSquarePlus aria-hidden="true" size={19} /><h1>{visibleChat?.chat.title ?? "New conversation"}</h1></div>
          <button type="button" className="secondary compact" disabled={!!pending} onClick={() => libraryProps.onChat(null)}><Plus size={16} /> New chat</button></div>
        <div className="conversation-body">
          {(notice || libraryError) && <div className="notice" role="status">{libraryError || notice}<button type="button" className="icon-button" onClick={() => setNotice("")} aria-label="Dismiss notification" disabled={!!libraryError}><X size={15} /></button></div>}
          <div className="transcript" aria-label="Messages" aria-live="polite">
            {!allMessages.length && !pending && <div className="welcome">
              <span className="welcome-icon"><ScanText size={34} strokeWidth={1.6} /></span>
              <h2>Ask your documents</h2>
              <p>Find details in your files and check the original passages behind each answer.</p>
              {!readyCount && <button type="button" className="primary" onClick={libraryProps.onUpload}><Plus size={17} /> Upload a document</button>}
              {!!readyCount && <div className="starters">{starters.map((starter) =>
                <button type="button" key={starter} onClick={() => setQuestion(starter)}><BookOpen size={15} />{starter}</button>)}</div>}
            </div>}
            {allMessages.map((item) => <ChatMessage key={item.id} item={item} inspect={inspect} />)}
            {pending && <><div className="question-bubble">{pending}</div><p className="thinking"><LoaderCircle size={18} className="animate-spin" /> Checking your documents…</p></>}
            <div ref={messagesEnd} />
          </div>
        </div>
        <div className="composer-area">
          {error && <p role="alert" className="error composer-error">{error}</p>}
          <form className="composer" onSubmit={ask}>
            <textarea aria-label="Ask a question" rows={2} placeholder="Ask a question about your documents…" maxLength={2000} value={question}
              onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
              }} />
            <div className="composer-row"><span><FileText size={16} />{selectedCount ? (selection === null ? "All ready documents" : selectedCount + " selected") + " · " + readyCount + " ready" : "Select a ready document"}</span>
              <button className="send" aria-label="Send question" type="submit" disabled={!!pending || !question.trim() || !selectedCount}><ArrowUp size={19} /></button></div>
          </form>
          <p className="composer-note"><ShieldCheck size={14} /> Check cited passages before acting on an answer.</p>
        </div>
      </main>
      {source && !narrow && <aside className="source-desktop" aria-label="Source inspector">
        <div className="panel-top"><h2>Source {source.number}</h2><button type="button" className="icon-button" onClick={closeSource} aria-label="Close source" ref={sourceClose}><X size={19} /></button></div>
        <div className="source-body">{sourceBody}</div>
      </aside>}
    </div>
    {libraryOpen && <Panel title="Workspace library" onClose={() => setLibraryOpen(false)} side="library"><LibraryPanel {...libraryProps} /></Panel>}
    {source && narrow && <Panel title={"Source " + source.number} onClose={closeSource} side="source"><div className="source-body">{sourceBody}</div></Panel>}
    {action && <Panel title={title} onClose={() => { if (!working) setAction(null); }} side="modal">
      <form className="action-form" onSubmit={save}>
        {action.kind === "upload" ? <>
          <p>{action.document ? "Replace “" + action.document.name + "”? The current file, searchable data, and all chats are removed as soon as the replacement is accepted." :
            "Choose a text-based PDF or UTF-8 TXT file (up to 20 MB). When it is ready, the workspace clears earlier chats and citations."}</p>
          <p className="privacy-copy">OpenAI processes extracted text for indexing and selected passages and questions for answers. Provider retention depends on your API project. Use synthetic or nonconfidential files in this take-home.</p>
          <label className="pick-file"><Upload size={18} /><span>{file?.name ?? "Choose PDF or TXT"}</span><input type="file" aria-label="Choose PDF or TXT" accept=".pdf,.txt,application/pdf,text/plain" disabled={working} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          {working && <div role="status"><progress max={100} value={progress ?? undefined} /> {progress === null ? "Uploading…" : progress === 100 ? "Saving upload…" : progress + "%"}</div>}
        </> : action.kind === "delete" ? <>
          <p>Delete “{action.document.name}”? This permanently removes its original file, searchable data, indexing job, and all workspace chats.</p>
          <p className="privacy-copy">Downloaded files, provider retention, and database backups or WAL may outlast deletion.</p>
        </> : <p>This conversation and its messages will be removed from your workspace.</p>}
        {actionError && <p className="error" role="alert">{actionError}</p>}
        <div className="action-buttons"><button className="secondary" type="button" disabled={working} onClick={() => setAction(null)}>Cancel</button>
          <button className={action.kind === "upload" ? "primary" : "danger"} disabled={working || action.kind === "upload" && !file}>
            {working ? "Working…" : action.kind === "upload" ? action.document ? "Replace file" : "Upload file" : action.kind === "delete" ? "Delete document" : "Delete chat"}
          </button></div>
      </form>
    </Panel>}
  </div>;
}

function ChatMessage({ item, inspect }: { item: Message; inspect: (source: Source, trigger: HTMLButtonElement) => void }) {
  if (item.role === "user") return <div className="question-bubble">{item.question}</div>;
  return <article className="answer">
    <span className="answer-icon"><ScanText size={17} /></span>
    <div>
      <h2>DocLens</h2>
      {item.claims.map((claim, index) => <p key={index}><span>{claim.text}</span> {claim.citations.map((number) => {
        const source = item.sources.find((source) => source.number === number);
        return source && <button className="citation" type="button" key={number} aria-label={"Source " + number + ", " + source.filename + ", " + spot(source)}
          onClick={(event) => inspect(source, event.currentTarget)}>[{number}]</button>;
      })}</p>)}
      {item.explanation && <p className="answer-note">{item.explanation}</p>}
    </div>
  </article>;
}
