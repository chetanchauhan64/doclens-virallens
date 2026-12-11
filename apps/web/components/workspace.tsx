"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownToLine, ArrowUp, BookOpen, FileText, FolderOpen, Layers3, LoaderCircle, LogOut, MessagesSquare, Pin, Plus, RefreshCw, ScanText, ShieldCheck, Upload, X,
} from "lucide-react";
import type { Answer, Chat, ChatList, Conversation, DocumentInfo, Library, Message, Note, NoteList, Source, User } from "@doclens/shared";
import { api, ApiFailure } from "../lib/api";
import { transfer, type Uploaded } from "../lib/upload";
import { Brand } from "./brand";
import { LibraryPanel, fileUrl } from "./library";
import { Panel } from "./panel";
import { ResearchDesk } from "./research-desk";

type Action = { kind: "upload"; document: DocumentInfo | null } | { kind: "delete"; document: DocumentInfo } | { kind: "delete-chat"; id: string };

const starters = ["Summarize the key points", "What deadlines are mentioned?", "Which terms should I review?"];
const message = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const spot = (source: Source) => "page" in source ? "Page " + source.page :
  source.lineStart === source.lineEnd ? "Line " + source.lineStart : "Lines " + source.lineStart + "–" + source.lineEnd;
const currentChat = () => new URLSearchParams(window.location.search).get("chat");

const narrowQuery = "(max-width: 1020px)";
function subscribeToWidth(change: () => void) {
  const query = window.matchMedia(narrowQuery);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
const isNarrow = () => window.matchMedia(narrowQuery).matches;
const isWideServer = () => false;

export function Workspace({ user, provider }: { user: User; provider: "Google Gemini" | "OpenAI" }) {
  const search = useSearchParams();
  const narrow = useSyncExternalStore(subscribeToWidth, isNarrow, isWideServer);
  const chatId = search.get("chat");
  const [library, setLibrary] = useState<Library>({ documents: [], corpusRevision: user.corpusRevision });
  const [chats, setChats] = useState<Chat[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [deskOpen, setDeskOpen] = useState(false);
  const [noteEditor, setNoteEditor] = useState<{ id?: string; title: string; body: string } | null>(null);
  const [noteError, setNoteError] = useState("");
  const [noteWorking, setNoteWorking] = useState(false);
  const [pinning, setPinning] = useState<string | null>(null);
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
  const [pending, setPending] = useState<{ text: string; chatId: string | null } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const revision = useRef(user.corpusRevision);
  const pollBackoff = useRef(0);
  const syncFlight = useRef<Promise<void> | null>(null);
  const libraryEpoch = useRef(0);
  const conversationEpoch = useRef(0);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const sourceTrigger = useRef<HTMLButtonElement | null>(null);
  const sourceClose = useRef<HTMLButtonElement>(null);
  const sourceLoad = useRef(0);
  const composer = useRef<HTMLTextAreaElement>(null);
  const scrollToMessage = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const asking = useRef<{ chatId: string | null } | null>(null);

  const selectChat = useCallback((id: string | null, replace = false) => {
    window.history[replace ? "replaceState" : "pushState"](null, "", id ? "/app?chat=" + encodeURIComponent(id) : "/app");
    conversationEpoch.current++;
    setConversation(null);
    sourceLoad.current++;
    setSource(null);
    setContext("");
    setError("");
  }, []);

  const invalidate = useCallback((next: number) => {
    if (next <= revision.current) return;
    revision.current = next;
    selectChat(null, true);
    setChats([]);
    setNotes([]);
    setNoteEditor(null);
    setNotice("Your sources changed. Previous chats and notes were cleared.");
    setLibrary((current) => ({ ...current, corpusRevision: next }));
  }, [selectChat]);

  const signedOut = useCallback(() => {
    revision.current = Number.MAX_SAFE_INTEGER;
    setConversation(null);
    sourceLoad.current++;
    setSource(null);
    setChats([]);
    setNotes([]);
    setNoteEditor(null);
    setLibrary({ documents: [], corpusRevision: revision.current });
    window.location.replace("/login");
  }, []);

  const sync = useCallback(() => {
    if (syncFlight.current) return syncFlight.current;
    const epoch = libraryEpoch.current;
    const work = (async () => {
      try {
        const [docs, history, notebook] = await Promise.all([
          api<Library>("/documents"), api<ChatList>("/chats"), api<NoteList>("/notes"),
        ]);
        if (epoch !== libraryEpoch.current) return;
        invalidate(Math.max(docs.corpusRevision, history.corpusRevision, notebook.corpusRevision));
        if (docs.corpusRevision === revision.current) {
          setLibrary(docs);
          setSelection((current) => current?.filter((id) => docs.documents.some((doc) => doc.id === id && doc.status === "ready")) ?? null);
        }
        if (history.corpusRevision === revision.current) setChats(history.chats);
        if (notebook.corpusRevision === revision.current) setNotes(notebook.notes);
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

  const loadChat = useCallback(async (id: string, finishSend = false) => {
    const epoch = ++conversationEpoch.current;
    const active = () => epoch === conversationEpoch.current && currentChat() === id;
    try {
      const result = await api<Conversation>("/chats/" + encodeURIComponent(id));
      if (!active() || result.corpusRevision < revision.current) return;
      if (result.corpusRevision > revision.current) { invalidate(result.corpusRevision); return; }
      setConversation(result);
      if (finishSend) setPending(null);
    } catch (error) {
      if (!active()) return;
      if (error instanceof ApiFailure && error.status === 401) signedOut();
      else if (error instanceof ApiFailure && (error.status === 404 || error.status === 422)) {
        selectChat(null, true);
        setNotice("This chat is unavailable.");
      } else throw error;
    }
  }, [invalidate, selectChat, signedOut]);

  useEffect(() => {
    if (chatId && asking.current?.chatId !== chatId) {
      void loadChat(chatId).catch((error: unknown) => setError(message(error)));
    }
  }, [chatId, loadChat]);

  const visibleChat = conversation?.chat.id === chatId && conversation.corpusRevision === library.corpusRevision ? conversation : null;
  const allMessages = visibleChat?.messages ?? [];
  useEffect(() => {
    if (scrollToMessage.current) {
      const element = document.getElementById("answer-" + scrollToMessage.current);
      if (element) {
        element.scrollIntoView({ block: "nearest" });
        element.focus({ preventScroll: true });
        scrollToMessage.current = null;
        return;
      }
    }
    if (pending || allMessages.length) messagesEnd.current?.scrollIntoView({ block: "nearest" });
  }, [pending, allMessages.length, chatId]);

  function report(caught: unknown, local = false) {
    if (caught instanceof ApiFailure) {
      if (caught.status === 401) { signedOut(); return; }
      if (caught.corpusRevision !== undefined) invalidate(caught.corpusRevision);
      if (caught.status === 409 || caught.status === 404) void sync();
    }
    (local ? setActionError : setError)(message(caught));
  }

  async function send(prompt: string, fromComposer = false) {
    const text = prompt.trim();
    if (!text || asking.current || !selectedCount) return;
    setError("");
    setNotice("");
    if (fromComposer) setQuestion("");
    let id = chatId;
    asking.current = { chatId: id };
    setPending({ text, chatId: id });
    let delivered = false;
    const askedRevision = revision.current;
    try {
      if (!id) {
        const created = await api<Chat & { corpusRevision: number }>("/chats", "POST", {});
        if (created.corpusRevision !== askedRevision) {
          invalidate(created.corpusRevision);
          throw new Error("Your library changed. Review the selected documents and try again.");
        }
        id = created.id;
        asking.current.chatId = id;
        setPending({ text, chatId: id });
        selectChat(id);
      }
      const answer = await api<Answer>("/chats/" + id + "/messages", "POST", {
        question: text, corpusRevision: askedRevision, ...(selection === null ? {} : { documentIds: selection }),
      });
      delivered = true;
      if (answer.corpusRevision !== revision.current || currentChat() !== id) return;
      await loadChat(id, true);
      void sync();
    } catch (caught) {
      if (!delivered) setQuestion((draft) => draft || prompt);
      report(delivered ? new Error("Your question was sent. Refresh the chat to load the answer.") : caught);
    } finally {
      asking.current = null;
      setPending(null);
    }
  }

  function inspect(cited: Source, trigger: HTMLButtonElement) {
    sourceLoad.current++;
    setContext("");
    setDeskOpen(false);
    sourceTrigger.current = trigger;
    setSource(cited);
  }

  function closeSource() {
    sourceLoad.current++;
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
    const load = ++sourceLoad.current;
    try {
      const fresh = await api<Omit<Source, "number">>("/sources/" + source.chunkId);
      if (at === revision.current && load === sourceLoad.current) setContext(fresh.quote);
    } catch (caught) { if (load === sourceLoad.current) report(caught); }
  }

  function show(action: Action) {
    setFile(null);
    setActionError("");
    setProgress(null);
    setAction(action);
    setLibraryOpen(false);
    setDeskOpen(false);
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
        setNotice(action.document ? "Replacement received. The previous version, chats, and notes were removed." : "Upload received. DocLens is indexing your document.");
      } else if (action.kind === "delete") {
        const result = await api<{ corpusRevision: number }>("/documents/" + action.document.id + "?expectedVersion=" + action.document.version, "DELETE");
        libraryEpoch.current++;
        invalidate(result.corpusRevision);
        setLibrary((current) => ({
          ...current, documents: current.documents.filter((doc) => doc.id !== action.document.id),
        }));
        setNotice("Document, previous chats, and notes deleted.");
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

  async function refreshWorkspace() {
    libraryEpoch.current++;
    channel.current?.postMessage({ type: "library" });
    await syncFlight.current;
    await sync();
  }

  async function refreshView() {
    setRefreshing(true);
    setError("");
    libraryEpoch.current++;
    try {
      await syncFlight.current;
      await sync();
      const id = currentChat();
      if (id && asking.current?.chatId !== id) await loadChat(id);
    } catch (caught) { report(caught); }
    finally { setRefreshing(false); }
  }

  function addNote() {
    setNoteError("");
    setDeskOpen(false);
    setNoteEditor({ title: "", body: "" });
  }

  async function openNote(note: Note) {
    if (note.chatId && note.messageId) {
      if (asking.current) return;
      scrollToMessage.current = note.messageId;
      setDeskOpen(false);
      if (currentChat() !== note.chatId) selectChat(note.chatId);
      else {
        const element = document.getElementById("answer-" + note.messageId);
        element?.scrollIntoView({ block: "nearest" });
        element?.focus({ preventScroll: true });
        scrollToMessage.current = null;
      }
      return;
    }
    const at = revision.current;
    try {
      const opened = await api<Note & { body: string }>("/notes/" + note.id);
      if (at !== revision.current) return;
      setDeskOpen(false);
      setNoteError("");
      setNoteEditor({ id: note.id, title: opened.title, body: opened.body });
    } catch (caught) { report(caught); }
  }

  async function storeNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!noteEditor || noteWorking || !noteEditor.title.trim() || !noteEditor.body.trim()) return;
    setNoteWorking(true);
    setNoteError("");
    try {
      const { id, ...draft } = noteEditor;
      await api(id ? "/notes/" + id : "/notes", id ? "PUT" : "POST", { ...draft, corpusRevision: revision.current });
      setNoteEditor(null);
      await refreshWorkspace();
    } catch (caught) {
      if (caught instanceof ApiFailure && (caught.status === 401 || caught.status === 409)) report(caught);
      else setNoteError(message(caught));
    } finally { setNoteWorking(false); }
  }

  async function deleteNote(id: string) {
    if (noteWorking) return;
    setNoteWorking(true);
    setNoteError("");
    try {
      await api("/notes/" + id + "?corpusRevision=" + revision.current, "DELETE");
      setNoteEditor(null);
      await refreshWorkspace();
    } catch (caught) {
      if (caught instanceof ApiFailure && (caught.status === 401 || caught.status === 409)) report(caught);
      else setNoteError(message(caught));
    } finally { setNoteWorking(false); }
  }

  async function togglePin(answer: Answer) {
    if (pinning || answer.corpusRevision !== revision.current) return;
    const note = notes.find(({ messageId }) => messageId === answer.messageId);
    setPinning(answer.messageId);
    try {
      if (note) await api("/notes/" + note.id + "?corpusRevision=" + answer.corpusRevision, "DELETE");
      else await api("/notes/pin", "POST", { messageId: answer.messageId, corpusRevision: answer.corpusRevision });
      await refreshWorkspace();
    } catch (caught) { report(caught); }
    finally { setPinning(null); }
  }

  function research(prompt: string) {
    if (!selectedCount || asking.current) return;
    setDeskOpen(false);
    void send(prompt);
  }

  const readyCount = library.documents.filter((doc) => doc.status === "ready").length;
  const pendingText = pending?.chatId === chatId ? pending.text : "";
  const selectedCount = selection?.length ?? readyCount;
  const libraryProps = {
    documents: library.documents, chats, chatId, selection, onToggle: toggle, onAll: (enabled: boolean) => setSelection(enabled ? null : []),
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
  const desk = <ResearchDesk notes={notes} onAdd={addNote} onOpen={(note) => void openNote(note)} onPrompt={research}
    hasSources={!!selectedCount} busy={!!pending} />;
  const title = action?.kind === "delete" ? "Delete document?" : action?.kind === "delete-chat" ? "Delete chat?" :
    action?.document ? "Replace document" : "Upload document";

  return <div className="workspace">
    <header className="workspace-header">
      <div className="header-brand">
        <button type="button" className="icon-button mobile-library" aria-label="Open library" onClick={() => setLibraryOpen(true)}><FolderOpen size={21} /></button>
        <Brand href="/app" /><span className="workspace-name">Document workspace</span>
      </div>
      <div className="header-user">
        <button type="button" className="icon-button mobile-desk" aria-label="Open research desk" onClick={() => setDeskOpen(true)}><Layers3 size={20} /></button>
        <span className="profile-badge" title={user.email} aria-label={user.email}>{user.email[0]?.toUpperCase()}</span>
        <button type="button" className="icon-button" title="Sign out" aria-label="Sign out" onClick={() => void logout()}><LogOut size={18} /></button>
      </div>
    </header>
    <div className="workspace-grid">
      <aside className="sidebar" aria-label="Workspace library"><LibraryPanel {...libraryProps} /></aside>
      <main className="conversation" id="main-content">
        <div className="conversation-top">
          <div><MessagesSquare aria-hidden="true" size={19} /><h1 title={visibleChat?.chat.title}>{visibleChat?.chat.title ?? "Chat"}</h1></div>
          <div className="conversation-actions"><button type="button" className="icon-button" title="Refresh workspace" aria-label="Refresh workspace"
            aria-busy={refreshing} disabled={refreshing} onClick={() => void refreshView()}><RefreshCw size={17} className={refreshing ? "animate-spin" : undefined} /></button>
            <button type="button" className="secondary compact" disabled={!!pending} onClick={() => libraryProps.onChat(null)}><Plus size={16} /> New chat</button></div>
        </div>
        <div className="conversation-body">
          {(notice || libraryError) && <div className="notice" role="status">{libraryError || notice}<button type="button" className="icon-button" onClick={() => setNotice("")} aria-label="Dismiss notification" disabled={!!libraryError}><X size={15} /></button></div>}
          <div className="transcript" aria-label="Messages" aria-live="polite">
            {!allMessages.length && !pendingText && <div className="welcome">
              <span className="welcome-icon"><ScanText size={34} strokeWidth={1.6} /></span>
              <h2>Ask your documents</h2>
              <p>Find details in your files and check the original passages behind each answer.</p>
              {!readyCount && <button type="button" className="primary" onClick={libraryProps.onUpload}><Plus size={17} /> Upload a document</button>}

            </div>}
            {allMessages.map((item) => <ChatMessage key={item.id} item={item} inspect={inspect}
              pinned={notes.some(({ messageId }) => messageId === item.id)} saving={pinning === item.id} onPin={(answer) => void togglePin(answer)} />)}
            {pendingText && <><div className="question-bubble">{pendingText}</div><p className="thinking"><LoaderCircle size={18} className="animate-spin" /> Checking your documents…</p></>}
            <div ref={messagesEnd} />
          </div>
        </div>
        <div className="composer-area">
          {error && <p role="alert" className="error composer-error">{error}</p>}
          <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(question, true); }}>
            <textarea ref={composer} aria-label="Ask a question" rows={2} placeholder="Ask a question about your documents…" maxLength={2000} value={question}
              onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
              }} />
            {!!readyCount && !pending && <div className="starters">{starters.map((starter) =>
              <button type="button" key={starter} onClick={() => { setQuestion(starter); composer.current?.focus(); }}><BookOpen size={14} />{starter}</button>)}</div>}
            <div className="composer-row"><span><FileText size={16} />{selectedCount ? (selection === null ? "All ready documents" : selectedCount + " selected") + " · " + readyCount + " ready" : "Select a ready document"}</span>
              <button className="send" aria-label="Send question" type="submit" disabled={!!pending || !question.trim() || !selectedCount}><ArrowUp size={19} /></button></div>
          </form>
          <p className="composer-note"><ShieldCheck size={14} /> Check cited passages before acting on an answer.</p>
        </div>
      </main>
      {!narrow && <aside className="research-panel" aria-label={source ? "Source inspector" : "Research desk"}>
        {source ? <>
          <div className="panel-top"><h2>Source {source.number}</h2><button type="button" className="icon-button" onClick={closeSource} aria-label="Close source" ref={sourceClose}><X size={19} /></button></div>
          <div className="source-body">{sourceBody}</div>
        </> : <>
          <div className="panel-top research-heading"><h2><Layers3 size={18} aria-hidden="true" /> Research desk</h2></div>
          {desk}
        </>}
      </aside>}
    </div>
    {libraryOpen && <Panel title="Workspace library" onClose={() => setLibraryOpen(false)} side="library"><LibraryPanel {...libraryProps} /></Panel>}
    {deskOpen && narrow && <Panel title="Research desk" onClose={() => setDeskOpen(false)} side="source">{desk}</Panel>}
    {source && narrow && <Panel title={"Source " + source.number} onClose={closeSource} side="source"><div className="source-body">{sourceBody}</div></Panel>}
    {noteEditor && <Panel title={noteEditor.id ? "Edit note" : "Add note"} onClose={() => { if (!noteWorking) setNoteEditor(null); }} side="modal">
      <form className="action-form note-form" onSubmit={storeNote}>
        <label>Title<input value={noteEditor.title} maxLength={120} required onChange={(event) => setNoteEditor({ ...noteEditor, title: event.target.value })} /></label>
        <label>Note<textarea rows={5} value={noteEditor.body} maxLength={4000} required onChange={(event) => setNoteEditor({ ...noteEditor, body: event.target.value })} /></label>
        <p className="privacy-copy">Notes are private and clear when the searchable sources change.</p>
        {noteError && <p className="error" role="alert">{noteError}</p>}
        <div className="action-buttons">
          {noteEditor.id && <button className="text-button error note-delete" type="button" disabled={noteWorking} onClick={() => void deleteNote(noteEditor.id!)}>Delete note</button>}
          <button className="secondary" type="button" disabled={noteWorking} onClick={() => setNoteEditor(null)}>Cancel</button>
          <button className="primary" disabled={noteWorking || !noteEditor.title.trim() || !noteEditor.body.trim()}>{noteWorking ? "Working…" : "Save note"}</button>
        </div>
      </form>
    </Panel>}
    {action && <Panel title={title} onClose={() => { if (!working) setAction(null); }} side="modal">
      <form className="action-form" onSubmit={save}>
        {action.kind === "upload" ? <>
          <p>{action.document ? "Replace “" + action.document.name + "”? The current file, searchable data, and all chats and notes are removed as soon as the replacement is accepted." :
            "Choose a text-based PDF or UTF-8 TXT file (up to 20 MB). When it is ready, the workspace clears earlier chats and notes."}</p>
          <p className="privacy-copy">{provider} processes extracted text for indexing and selected passages and questions for answers. Provider retention depends on your API project. Use synthetic or nonconfidential files in this take-home.</p>
          <label className="pick-file"><Upload size={18} /><span>{file?.name ?? "Choose PDF or TXT"}</span><input type="file" aria-label="Choose PDF or TXT" accept=".pdf,.txt,application/pdf,text/plain" disabled={working} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          {working && <div role="status"><progress max={100} value={progress ?? undefined} /> {progress === null ? "Uploading…" : progress === 100 ? "Saving upload…" : progress + "%"}</div>}
        </> : action.kind === "delete" ? <>
          <p>Delete “{action.document.name}”? This permanently removes its original file, searchable data, indexing job, and all workspace chats and notes.</p>
          <p className="privacy-copy">Downloaded files, provider retention, and database backups or WAL may outlast deletion.</p>
        </> : <p>This conversation, its messages, and any saved answers from it will be removed.</p>}
        {actionError && <p className="error" role="alert">{actionError}</p>}
        <div className="action-buttons"><button className="secondary" type="button" disabled={working} onClick={() => setAction(null)}>Cancel</button>
          <button className={action.kind === "upload" ? "primary" : "danger"} disabled={working || action.kind === "upload" && !file}>
            {working ? "Working…" : action.kind === "upload" ? action.document ? "Replace file" : "Upload file" : action.kind === "delete" ? "Delete document" : "Delete chat"}
          </button></div>
      </form>
    </Panel>}
  </div>;
}

function ChatMessage({ item, inspect, pinned, saving, onPin }: {
  item: Message; inspect: (source: Source, trigger: HTMLButtonElement) => void;
  pinned: boolean; saving: boolean; onPin: (answer: Answer) => void;
}) {
  if (item.role === "user") return <div className="question-bubble">{item.question}</div>;
  return <article className="answer" id={"answer-" + item.messageId} tabIndex={-1}>
    <span className="answer-icon"><ScanText size={17} /></span>
    <div>
      <h2>DocLens</h2>
      {item.claims.map((claim, index) => <p key={index}><span>{claim.text}</span> {claim.citations.map((number) => {
        const source = item.sources.find((source) => source.number === number);
        return source && <button className="citation" type="button" key={number} aria-label={"Source " + number + ", " + source.filename + ", " + spot(source)}
          onClick={(event) => inspect(source, event.currentTarget)}>[{number}]</button>;
      })}</p>)}
      {item.explanation && <p className="answer-note">{item.explanation}</p>}
      {!!item.claims.length && <button type="button" className="pin-answer" aria-pressed={pinned} disabled={saving} onClick={() => onPin(item)}>
        <Pin size={14} /> {pinned ? "Saved to notes" : "Save to notes"}
      </button>}
    </div>
  </article>;
}
