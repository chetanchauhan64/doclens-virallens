"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Panel({ title, children, onClose, side }: {
  title: string; children: ReactNode; onClose: () => void; side: "library" | "source" | "modal";
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} className={"panel panel-" + side}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="panel-content">
      <div className="panel-top"><h2>{title}</h2><button type="button" className="icon-button" aria-label={"Close " + title.toLowerCase()} onClick={onClose}><X size={19} /></button></div>
      {children}
    </div>
  </dialog>;
}
