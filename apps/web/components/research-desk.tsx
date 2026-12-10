"use client";

import { CalendarClock, Columns2, FileText, ListChecks, NotebookPen, Pin, Plus, StickyNote } from "lucide-react";
import type { Note } from "@doclens/shared";

const tools = [
  { label: "Briefing", detail: "Summarize key points", icon: FileText, color: "iris",
    prompt: "Summarize the key points in the selected documents and cite the supporting passages." },
  { label: "Compare", detail: "Find differences", icon: Columns2, color: "teal",
    prompt: "Compare the selected documents. Identify agreements and conflicts and cite each side. If there is only one document, say what can be compared within it." },
  { label: "Timeline", detail: "Collect dates", icon: CalendarClock, color: "amber",
    prompt: "List the dated events, deadlines, and time windows explicitly stated in the selected documents, with citations." },
  { label: "Checklist", detail: "Extract actions", icon: ListChecks, color: "rose",
    prompt: "List the required actions explicitly described in the selected documents. Preserve conditions and cite each action." },
];

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ResearchDesk({ notes, onAdd, onOpen, onPrompt, busy, hasSources }: {
  notes: Note[]; onAdd: () => void; onOpen: (note: Note) => void; onPrompt: (prompt: string) => void;
  busy: boolean; hasSources: boolean;
}) {
  return <div className="desk-content">
    <section className="desk-tools" aria-label="Research tools">
      <div className="desk-section-heading"><h3>Explore your sources</h3></div>
      <div className="research-tools">
        {tools.map(({ label, detail, icon: Icon, color, prompt }) => <button key={label} type="button"
          className="research-tool" aria-label={label + " · " + detail} disabled={busy || !hasSources} onClick={() => onPrompt(prompt)}>
          <span className={"tool-icon tool-" + color}><Icon size={20} strokeWidth={1.75} aria-hidden="true" /></span>
          <strong>{label}</strong><span>{detail}</span>
        </button>)}
      </div>
    </section>
    <section className="desk-notes" aria-labelledby="desk-notes-heading">
      <div className="desk-section-heading"><h3 id="desk-notes-heading">Notes</h3><button type="button" className="text-button desk-add" onClick={onAdd}><Plus size={16} /> Add note</button></div>
      {notes.length ? <ul className="note-list">{notes.map((note) => <li key={note.id}>
        <button className="note-card" type="button" onClick={() => onOpen(note)}>
          <span className="note-icon">{note.messageId ? <Pin size={17} /> : <StickyNote size={17} />}</span>
          <span className="note-summary"><strong>{note.title}</strong><span>{note.preview}</span>
            <small>{note.messageId ? "Saved answer" : "Note"} · {dateFormat.format(new Date(note.updatedAt))}</small></span>
        </button>
      </li>)}</ul> : <div className="notes-empty"><NotebookPen size={22} strokeWidth={1.6} /><span>Save a cited answer or add your own note.</span></div>}
    </section>
  </div>;
}
