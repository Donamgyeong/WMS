"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { correctionInbox } from "./correction-service";
import { displayValue } from "@/modules/workspace/management-ui";
import { createAttendanceRequestId } from "./request-id";
import { eventTypes, type EventType } from "./domain";
import type { CorrectionChange } from "./correction-domain";
type Inbox = Awaited<ReturnType<typeof correctionInbox>>;
type Draft = { id?: string; eventType: EventType; time: string; exclude: boolean };
const labels = { CLOCK_IN: "출근", CLOCK_OUT: "퇴근", BREAK_START: "휴게 시작", BREAK_END: "휴게 종료" };
const localTime = (value: Date | string) => new Date(new Date(value).getTime() + 9 * 3600000).toISOString().slice(0, 16);
const at = (value: Date | string) => new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
export function CorrectionClient({ mode = "employee" }: { mode?: "employee" | "admin" }) {
  const endpoint = mode === "admin" ? "/api/admin/attendance/corrections" : "/api/attendance/corrections";
  const [data, setData] = useState<Inbox>();
  const [sessionId, setSessionId] = useState("");
  const [draft, setDraft] = useState<Draft[]>([]);
  const [reason, setReason] = useState("");
  const [decisionReason, setDecisionReason] = useState<Record<string, string>>({});
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const refresh = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const result = await response.json(); if (!response.ok) throw new Error(result.error); setData(result);
  }, [endpoint]);
  useEffect(() => {
    const run = () => void refresh().catch(e => setError(e.message));
    const initial = setTimeout(run, 0); const interval = setInterval(run, 30000);
    return () => { clearTimeout(initial); clearInterval(interval); };
  }, [refresh]);
  async function mutate(action: string, body: unknown) {
    if (busy) return; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${endpoint}${action ? `?action=${action}` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setNotice(action === "read" ? "알림을 읽었습니다." : "처리를 완료했습니다. 아래 목록에서 상태를 확인하세요.");
      if (!action) { setSessionId(""); setDraft([]); setReason(""); request.current = null; }
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "처리에 실패했습니다."); }
    finally { setBusy(false); }
  }
  function submit() {
    const changes: CorrectionChange[] = draft.map(row => row.exclude ? { operation: "EXCLUDE", eventId: row.id } : { operation: row.id ? "UPDATE" : "ADD", eventId: row.id, eventType: row.eventType, occurredAt: `${row.time}:00+09:00` });
    const body = { sessionId, reason, changes }; const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: createAttendanceRequestId() };
    void mutate("", { ...body, requestId: request.current.id });
  }
  return <div className="ws-live"><p className="ws-live-eyebrow">{mode === "admin" ? "ADMIN WORKSPACE" : "내 근태"}</p><h1>{mode === "admin" ? "근태 정정 승인" : "내 근태 정정 신청"}</h1><p>서울 시간 기준 · 원본과 이전 계산은 보존합니다. 승인 정책 미정 요청은 반영을 보류합니다.</p>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <section className="ws-live-card" aria-label="승인 알림"><h2>알림 · 미읽음 {data?.unreadCount ?? 0}건</h2>
      {data?.notifications.map(n => <p key={n.id}><a href={`#request-${n.requestId}`}>{n.title}</a> · {at(n.createdAt)} {n.readAt ? "읽음" : <button className="ws-secondary" disabled={busy} onClick={() => void mutate("read", { id: n.id })}>읽음 처리</button>}</p>)}
      {data?.notifications.length === 0 && <p>알림이 없습니다.</p>}
    </section>
    {mode === "employee" && <section className="ws-live-card"><h2>내 근태 정정 신청</h2>
      <form className="ws-correction-form" onSubmit={e => { e.preventDefault(); submit(); }}>
        <label>근무일<select aria-label="근무일" required value={sessionId} onChange={e => { setSessionId(e.target.value); const session = data?.sessions.find(s => s.id === e.target.value); setDraft(session?.events.map(v => ({ id: v.id, eventType: v.eventType, time: localTime(v.occurredAt), exclude: false })) ?? []); }}><option value="">선택하세요</option>{data?.sessions.map(s => <option key={s.id} value={s.id}>{s.workDate}</option>)}</select></label>
        {draft.map((row, i) => <div className="ws-live-filters" key={i}>
          <label>기록 종류<select value={row.eventType} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, eventType: e.target.value as EventType } : v))}>{eventTypes.map(v => <option key={v} value={v}>{labels[v]}</option>)}</select></label>
          <label>정정 시각<input aria-label="정정 시각" required={!row.exclude} type="datetime-local" value={row.time} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, time: e.target.value } : v))} /></label>
          {row.id ? <label><input type="checkbox" checked={row.exclude} onChange={e => setDraft(rows => rows.map((v, k) => k === i ? { ...v, exclude: e.target.checked } : v))} />기록 제외</label> : <button type="button" onClick={() => setDraft(rows => rows.filter((_, k) => k !== i))}>추가 취소</button>}
        </div>)}
        <button className="ws-correction-action" type="button" disabled={!sessionId || busy} onClick={() => setDraft(rows => [...rows, { eventType: "CLOCK_OUT", time: "", exclude: false }])}>누락 기록 추가</button>
        <label>신청 사유<input aria-label="신청 사유" required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="ws-correction-action" disabled={busy || !sessionId}>정정 신청</button>
      </form>
    </section>}
    <section aria-label="정정 요청 목록"><h2>정정 요청</h2>{data?.requests.map(r => <article className="ws-live-card" id={`request-${r.id}`} key={r.id}>
      <h3>{r.employeeName} · {at(r.createdAt)} · {displayValue(r.status)}</h3><p>신청 사유: {r.reason}</p>{r.decidedByName && <p>처리자: {r.decidedByName} · {r.decisionReason}</p>}
      <p>원본: {r.originalEvents.map(e => `${labels[e.eventType]} ${at(e.occurredAt)}`).join(" / ")}</p>
      <ul>{r.changes.map((c, i) => <li key={i}>{c.operation === "ADD" ? "추가" : c.operation === "EXCLUDE" ? "제외" : "변경"} · {c.eventType && labels[c.eventType]} {c.occurredAt && at(c.occurredAt)}</li>)}</ul>
      {r.status === "UNDECIDED" && <p>신청 당시 승인 정책 미정: 반려 후 정책 확정 시 다시 신청하세요.</p>}
      {r.status === "APPROVED" && <p>근로시간 반영 완료 · 임금은 관리자 재계산이 필요합니다. 확정 정산은 별도 조정 검토 대상입니다.</p>}
      {mode === "admin" && data.canApprove && r.employeeId !== data.employeeId && ["PENDING", "UNDECIDED"].includes(r.status) && <div className="ws-live-filters"><label>처리 사유<input aria-label={`처리 사유 ${r.id}`} maxLength={2000} value={decisionReason[r.id] ?? ""} onChange={e => setDecisionReason(v => ({ ...v, [r.id]: e.target.value }))} /></label><button disabled={busy || r.status === "UNDECIDED" || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "APPROVED", reason: decisionReason[r.id] })}>승인</button><button className="ws-danger" disabled={busy || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "REJECTED", reason: decisionReason[r.id] })}>반려</button></div>}
      {data.history.filter(h => h.requestId === r.id).map(h => <p key={h.id}>{at(h.createdAt)} · {h.actorName} · {displayValue(h.action)} · {h.reason}</p>)}
    </article>)}{data?.requests.length === 0 && <p>정정 요청이 없습니다.</p>}</section>
  </div>;
}
