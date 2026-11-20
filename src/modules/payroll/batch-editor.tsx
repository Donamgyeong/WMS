"use client";
import { useEffect, useState } from "react";
import type { batchPreview } from "./batch";
type Preview = Awaited<ReturnType<typeof batchPreview>>;
export function BatchEditor({ month, onSaved }: {month:string; onSaved:()=>Promise<void>}) {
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
    } catch (e) {setError(e instanceof Error ? e.message : "계산 요청에 실패했습니다.");}
    finally {setBusy(false); setRunning(false);}
  }
  const eligible = view?.rows.filter(r => r.eligible) ?? [];
  return <section className="ws-live-card"><p>{month} · 전체 조직</p>
    <button disabled={busy} onClick={() => void request("preview")}>대상·진행 상황 조회</button>
    {view && <><p>계산 대상 {eligible.length}명 · 처리 {eligible.filter(r => r.status && r.status !== "대기").length}명 · 재직 확인 필요 {view.rows.length - eligible.length}명</p>
    <ul>{view.rows.map(r => <li key={r.id}>{r.name} · {r.eligible ? r.status ?? "계산 전" : "재직 기간 확인 필요"} {r.detail} {(!r.eligible || r.status === "미확정") && <a href={r.eligible ? `/admin/contracts?employeeId=${encodeURIComponent(r.id)}` : `/admin/organization?employeeId=${encodeURIComponent(r.id)}`}>{r.eligible ? "계약 확인" : "재직 기간 확인"}</a>}</li>)}</ul>
    <div className="ws-inline-actions"><button className="ws-primary" disabled={busy || !eligible.length} onClick={() => void request("all")}>{eligible.length}명 전체 계산</button>
    {eligible.some(r => r.status === "대기" || r.status === "실패") && <button disabled={busy} onClick={() => void request("retry")}>미처리 직원 재시도</button>}</div></>}
    {busy && <p role="status">처리 중입니다.</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
