"use client";
import { useEffect, useState } from "react";
import type { batchPreview } from "./batch";
import { IssueGroup, StatusMessage, errorText } from "@/modules/workspace/feedback";
type Preview = Awaited<ReturnType<typeof batchPreview>>;
const isProblem = (r: Preview["rows"][number]) => !r.eligible || r.status === "미확정" || r.status === "실패";
export function BatchEditor({ month, openCount = 0, onSaved }: {month:string; openCount?:number; onSaved:()=>Promise<void>}) {
  const [view,setView] = useState<Preview>();
  const [busy,setBusy] = useState(false), [error,setError] = useState("");
  const [running,setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch("/api/admin/payroll/calculations?scope=all&month=" + month,{cache:"no-store",signal:controller.signal});
        if (response.ok && !controller.signal.aborted) setView(await response.json());
      } catch { /* The final request reports the operation outcome. */ }
    },1500);
    return () => { clearInterval(timer); controller.abort(); };
  },[running,month]);
  async function request(mode: "preview" | "all" | "retry") {
    setBusy(true); setRunning(mode !== "preview"); setError("");
    try {
      const url = "/api/admin/payroll/calculations";
      const response = mode === "preview" ? await fetch(url + "?scope=all&month=" + month,{cache:"no-store"}) : await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({scope:"all",month,revision:view?.revision,retry:mode === "retry"})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setView(data);
      if (mode !== "preview") await onSaved();
    } catch (e) {setError(errorText(e, "계산 요청에 실패했습니다."));}
    finally {setBusy(false); setRunning(false);}
  }
  // Show targets as soon as the dialog opens; state changes happen in the response callbacks only.
  useEffect(() => {
    if (openCount === 0) return;
    const controller = new AbortController();
    fetch("/api/admin/payroll/calculations?scope=all&month=" + month, { cache: "no-store", signal: controller.signal })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setView(data); setError(""); })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e, "대상 조회에 실패했습니다.")); });
    return () => controller.abort();
  }, [openCount, month]);
  const eligible = view?.rows.filter(r => r.eligible) ?? [];
  return <section className="ws-live-card"><p>{month} · 전체 조직</p>
    <button disabled={busy} onClick={() => void request("preview")}>대상·진행 상황 새로고침</button>
    {view && <><div className="ws-result-head"><span className="ws-chip">계산 대상 {eligible.length}명</span><span className="ws-chip ws-chip-ok">처리 {eligible.filter(r => r.status && r.status !== "대기").length}명</span>{view.rows.length - eligible.length > 0 && <span className="ws-chip ws-chip-warn">재직 확인 필요 {view.rows.length - eligible.length}명</span>}</div>
    <ul className="ws-row-list" aria-label="계산 대상 직원">{[...view.rows].sort((a, b) => Number(isProblem(b)) - Number(isProblem(a))).map(r => <li key={r.id} data-problem={isProblem(r)}>
      <div className="ws-row-head"><strong>{r.name}</strong><span className={`ws-chip ${isProblem(r) ? "ws-chip-warn" : ""}`}>{r.eligible ? r.status ?? "계산 전" : "재직 기간 확인 필요"}</span>{(!r.eligible || r.status === "미확정") && <a href={r.eligible ? `/admin/contracts?employeeId=${encodeURIComponent(r.id)}` : `/admin/organization?employeeId=${encodeURIComponent(r.id)}`}>{r.eligible ? "계약 확인" : "재직 기간 확인"}</a>}</div>
      {r.detail && !isProblem(r) && <small>{r.detail}</small>}
      {r.detail && isProblem(r) && <IssueGroup tone={r.status === "실패" ? "error" : "warning"} title={r.status === "실패" ? "실패 원인" : "미확정 사유·경고"} issues={r.detail.split(", ").filter(Boolean).map(title => ({ title }))} />}</li>)}</ul>
    <div className="ws-inline-actions"><button className="ws-primary" disabled={busy || !eligible.length} onClick={() => void request("all")}>{eligible.length}명 전체 계산</button>
    {eligible.some(r => r.status === "대기" || r.status === "실패") && <button disabled={busy} onClick={() => void request("retry")}>미처리 직원 재시도</button>}</div></>}
    {(busy || (openCount > 0 && !view && !error)) && <StatusMessage tone="loading">처리 중입니다.</StatusMessage>}{error && <StatusMessage tone="error" title="계산 요청 실패">{error}</StatusMessage>}
  </section>;
}
