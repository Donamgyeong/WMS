"use client";
import { useRef, useState, type ReactNode } from "react";

// children may be a render function that receives how many times the dialog was opened, so content can load on open.
export function ActionDialog({ title, children }: { title: string; children: ReactNode | ((openCount: number) => ReactNode) }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [openCount, setOpenCount] = useState(0);
  // Keep the editor mounted while the list refreshes. Native dialog supplies focus trapping and Escape.
  return <><div className="ws-inline-actions"><button className="ws-primary" type="button" onClick={() => { setOpenCount(count => count + 1); dialog.current?.showModal(); }}>{title}</button></div>
    <dialog ref={dialog} className="ws-config-dialog" aria-label={title}>
      <div className="ws-config-dialog-header"><h2>{title}</h2><button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      {typeof children === "function" ? children(openCount) : children}
    </dialog></>;
}
