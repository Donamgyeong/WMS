"use client";
import { useRef, type ReactNode } from "react";

export function ActionDialog({ title, children }: { title: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Keep the editor mounted while the list refreshes. Native dialog supplies focus trapping and Escape.
  return <><div className="ws-inline-actions"><button className="ws-primary" type="button" onClick={() => dialog.current?.showModal()}>{title}</button></div>
    <dialog ref={dialog} className="ws-config-dialog" aria-label={title}>
      <div className="ws-config-dialog-header"><h2>{title}</h2><button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      {children}
    </dialog></>;
}
