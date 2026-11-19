"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { correctionInbox } from "./correction-service";
import { displayValue } from "@/modules/workspace/management-ui";
import { recordLabels, safePersonalReturn } from "@/modules/calendar/personal-ui";
import { createAttendanceRequestId } from "./request-id";
import { eventTypes, type EventType } from "./domain";
import { parseCorrection, replayCorrections, validateCorrectedEvents, type CorrectionChange } from "./correction-domain";
import { correctionChanges, localInputTime, type CorrectionDraft, type OriginalRecord } from "./correction-editor-domain";
type Inbox = Awaited<ReturnType<typeof correctionInbox>>;
const at = (value: Date | string) => new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
function describe(event?: { eventType?: string; occurredAt?: Date | string }) {
  return event ? `${recordLabels[event.eventType ?? ""] ?? "기록"} ${event.occurredAt ? at(event.occurredAt) : ""}` : "이전 기록";
}
function ChangeDescription({ change, originals }: { change: CorrectionChange; originals: OriginalRecord[] }) {
  const before = originals.find(e => e.id === change.eventId);
  return <>{change.operation === "EXCLUDE" ? `${describe(before)} 제외` : change.operation === "ADD" ? `${describe(change)} 추가` : `${describe(before)} → ${describe(change)}`}</>;
}
export function CorrectionClient({ mode = "employee", initialSessionId, initialWorkDate, returnTo }: {
  mode?: "employee" | "admin"; initialSessionId?: string; initialWorkDate?: string; returnTo?: string;
}) {
  const endpoint = mode === "admin" ? "/api/admin/attendance/corrections" : "/api/attendance/corrections";
  const [data, setData] = useState<Inbox>();
  const [statusFilter, setStatusFilter] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [baseline, setBaseline] = useState<OriginalRecord[]>([]);
  const [draft, setDraft] = useState<CorrectionDraft[]>([]);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ changes: CorrectionChange[]; reason: string; workDate: string } | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (preview) previewHeading.current?.focus(); }, [preview]);
  const [decisionReason, setDecisionReason] = useState<Record<string, string>>({});
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null), initialized = useRef(false);
  function choose(session?: Inbox["sessions"][number]) {
    setSessionId(session?.id ?? ""); setBaseline(session?.events ?? []);
    setDraft(session?.events.map(v => ({ id: v.id, eventType: v.eventType, time: localInputTime(v.occurredAt), exclude: false })) ?? []);
    setPreview(null); setReason(""); setError("");
  }
  const refresh = useCallback(async () => {
    const response = await fetch(`${endpoint}${mode === "employee" && initialSessionId ? `?${new URLSearchParams({ sessionId: initialSessionId })}` : ""}`, { cache: "no-store" });
    const result: Inbox & { error?: string } = await response.json(); if (!response.ok) throw new Error(result.error);
    setData(result); setError("");
    if (!initialized.current && mode === "employee") {
      initialized.current = true;
      const session = initialSessionId ? result.sessions.find(s => s.id === initialSessionId) : initialWorkDate ? result.sessions.find(s => s.workDate === initialWorkDate) : undefined;
      if (session) choose(session);
      else if (initialSessionId || initialWorkDate) setError("선택한 근무 기록을 찾을 수 없습니다. 관리자에게 확인해 주세요.");
    }
  }, [endpoint, mode, initialSessionId, initialWorkDate]);
  useEffect(() => {
    const run = () => void refresh().catch(e => setError(e.message));
    const initial = setTimeout(run, 0), interval = setInterval(run, 30000);
    return () => { clearTimeout(initial); clearInterval(interval); };
  }, [refresh]);
  async function mutate(action: string, body: unknown) {
    if (busy) return; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${endpoint}${action ? `?action=${action}` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      if (!action) { choose(); request.current = null; }
      await refresh();
      setNotice(action === "read" ? "알림을 읽었습니다." : "처리를 완료했습니다. 아래 목록에서 상태를 확인하세요.");
    } catch (e) { setError(e instanceof Error ? e.message : "처리에 실패했습니다."); }
    finally { setBusy(false); }
  }
  function prepare() {
    try {
      const changes = correctionChanges(baseline, draft);
      if (!changes.length) throw new Error("변경된 기록이 없습니다. 수정·추가·제외할 기록을 확인하세요.");
      const parsed = parseCorrection({ sessionId, reason, changes, requestId: "preview-request" });
      const date = data?.sessions.find(s => s.id === sessionId)?.workDate;
      if (!date) throw new Error("근무일을 선택하세요.");
      const originals = baseline.map(e => ({ ...e, occurredAt: new Date(e.occurredAt), source: "PC" as const }));
      validateCorrectedEvents(replayCorrections(originals, [{ id: "preview", changes: parsed.changes }]), date);
      setPreview({ changes: parsed.changes, reason: parsed.reason, workDate: date }); setError(""); setNotice("");
    } catch (e) { setPreview(null); setError(e instanceof Error ? e.message : "변경 내용을 확인하세요."); }
  }
  function submit() {
    if (!preview) return;
    const body = { sessionId, reason: preview.reason, changes: preview.changes }, key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: createAttendanceRequestId() };
    void mutate("", { ...body, requestId: request.current.id });
  }
  const requests = data?.requests.filter(r => {
    if (statusFilter === "DONE") return ["APPROVED", "REJECTED"].includes(r.status);
    return !statusFilter || r.status === statusFilter;
  });
  return <div className="ws-live"><p className="ws-live-eyebrow">{mode === "admin" ? "ADMIN WORKSPACE" : "MY WORKSPACE"}</p><h1>{mode === "admin" ? "근태 정정 승인" : "내 근태 정정 신청"}</h1><p>{mode === "admin" ? "대상 근무일과 신청 전후 기록을 비교하고 처리 사유를 입력하세요." : "실제 기록과 다른 시각을 수정하거나 누락·중복 기록을 정정하세요. 원본은 보존합니다."}</p>
    {mode === "employee" && returnTo && <Link href={safePersonalReturn(returnTo)}>이전 근태 조회로 돌아가기 →</Link>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{!data && !error && <p role="status">정정 정보를 불러오는 중입니다.</p>}
    <section className="ws-live-card" aria-label="승인 알림"><h2>알림{data ? ` · 미읽음 ${data.unreadCount}건` : ""}</h2>
      {data?.notifications.map(n => <p key={n.id}><a href={`#request-${n.requestId}`} onClick={() => setStatusFilter("")}>{n.title}</a> · {at(n.createdAt)} {n.readAt ? "읽음" : <button className="ws-secondary" disabled={busy} onClick={() => void mutate("read", { id: n.id })}>읽음 처리</button>}</p>)}
      {data?.notifications.length === 0 && <p>알림이 없습니다.</p>}
    </section>
    {mode === "employee" && <section className="ws-live-card"><h2>정정할 근무 기록</h2>
      <form className="ws-correction-form" onChange={() => setPreview(null)} onSubmit={e => { e.preventDefault(); prepare(); }}>
        <fieldset disabled={busy} className="ws-correction-fields">
        <label>근무일<select aria-label="근무일" required value={sessionId} onChange={e => choose(data?.sessions.find(s => s.id === e.target.value))}><option value="">선택하세요</option>{data?.sessions.map(s => <option key={s.id} value={s.id}>{s.workDate}</option>)}</select></label>
        {draft.map((row, i) => <fieldset className="ws-correction-record" key={i}><legend>{i + 1}번째 기록{row.exclude ? " · 제외 예정" : ""}</legend><div className="ws-live-filters">
          <label>기록 종류<select aria-label={`기록 종류 ${i + 1}`} disabled={row.exclude} value={row.eventType} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, eventType: e.target.value as EventType } : v))}>{eventTypes.map(v => <option key={v} value={v}>{recordLabels[v]}</option>)}</select></label>
          <label>정정 시각<input aria-label="정정 시각" disabled={row.exclude} required={!row.exclude} type="datetime-local" step="0.001" value={row.time} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, time: e.target.value } : v))} /></label>
          {row.id ? <label className="ws-correction-exclude"><input type="checkbox" checked={row.exclude} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, exclude: e.target.checked } : v))} />기록 제외</label> : <button className="ws-secondary" type="button" onClick={() => setDraft(rows => rows.filter((_, k) => k !== i))}>추가 취소</button>}
        </div></fieldset>)}
        <button className="ws-secondary" type="button" disabled={!sessionId} onClick={() => { setPreview(null); setDraft(rows => [...rows, { eventType: "CLOCK_OUT", time: "", exclude: false }]); }}>누락 기록 추가</button>
        <label>신청 사유<textarea aria-label="신청 사유" required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="ws-correction-action" disabled={!sessionId}>변경 미리보기</button>
        </fieldset>
      </form>
      {preview && <section className="ws-correction-preview" aria-label="정정 변경 미리보기"><h3 ref={previewHeading} tabIndex={-1}>{preview.workDate} 변경 내용</h3><ul>{preview.changes.map((change, i) => <li key={i}><ChangeDescription change={change} originals={baseline} /></li>)}</ul><p>신청 사유: {preview.reason}</p><p>승인 정책에 따라 반영하며, 정책 미정인 경우 반영을 보류합니다.</p><div className="ws-inline-actions"><button className="ws-primary" disabled={busy} onClick={submit}>정정 신청</button><button className="ws-secondary" disabled={busy} onClick={() => setPreview(null)}>수정 계속하기</button></div></section>}
    </section>}
    <section aria-label="정정 요청 목록"><h2>정정 요청</h2>{mode === "admin" && <label>처리 상태<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">전체</option><option value="PENDING">처리 대기</option><option value="UNDECIDED">정책 미정</option><option value="DONE">처리 완료</option></select></label>}{data && requests?.map(r => <article className="ws-live-card" id={`request-${r.id}`} key={r.id}>
      <h3>{r.employeeName} · 근무일 {r.workDate ?? "미확인"} · 신청 {at(r.createdAt)} · {displayValue(r.status)}</h3><p>신청 사유: {r.reason}</p>{r.decidedByName && <p>처리자: {r.decidedByName} · {r.decisionReason}</p>}
      <details><summary>신청 전 기록</summary>{r.beforeEvents.map(e => <p key={e.id}>{describe(e)}</p>)}</details>
      <ul>{r.changes.map((change, i) => <li key={i}><ChangeDescription change={change} originals={r.beforeEvents} /></li>)}</ul>
      {r.status === "UNDECIDED" && <p>신청 당시 승인 정책이 미정입니다. 관리자에게 처리 기준을 확인해 주세요.</p>}
      {r.status === "APPROVED" && <p>{mode === "admin" ? "근로시간 반영 완료 · 임금은 관리자 재계산이 필요합니다. 확정 정산은 별도 조정 검토 대상입니다." : "근로시간에 반영했습니다. 내 근태에서 결과를 확인할 수 있습니다."}</p>}
      {mode === "admin" && r.status === "APPROVED" && r.workDate && <p><Link href={`/admin/settlements?employeeId=${encodeURIComponent(r.employeeId)}&month=${r.workDate.slice(0, 7)}`}>{r.employeeName} · {r.workDate.slice(0, 7)} 정산·별도 정정 검토 →</Link></p>}
      {mode === "admin" && data.canApprove && r.employeeId !== data.employeeId && ["PENDING", "UNDECIDED"].includes(r.status) && <div className="ws-live-filters"><label>처리 사유<input aria-label={`처리 사유 ${r.id}`} maxLength={2000} value={decisionReason[r.id] ?? ""} onChange={e => setDecisionReason(v => ({ ...v, [r.id]: e.target.value }))} /></label><button disabled={busy || r.status === "UNDECIDED" || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "APPROVED", reason: decisionReason[r.id] })}>승인</button><button className="ws-danger" disabled={busy || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "REJECTED", reason: decisionReason[r.id] })}>반려</button></div>}
      {data.history.filter(h => h.requestId === r.id).map(h => <p key={h.id}>{at(h.createdAt)} · {h.actorName} · {displayValue(h.action)} · {h.reason}</p>)}
    </article>)}{requests?.length === 0 && <p>정정 요청이 없습니다.</p>}</section>
  </div>;
}
