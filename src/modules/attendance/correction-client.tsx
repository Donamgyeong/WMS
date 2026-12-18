"use client";
import Link from "next/link";
import { dateTime } from "@/modules/dashboard/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import type { correctionInbox } from "./correction-service";
import { displayValue } from "@/modules/workspace/management-ui";
import { recordLabels, safePersonalReturn } from "@/modules/calendar/personal-ui";
import { createAttendanceRequestId } from "./request-id";
import { CorrectionRecords } from "./correction-records";
import { directCorrectionPolicy } from "./direct-correction-policy";
import { parseCorrection, replayCorrections, validateCorrectedEvents, type CorrectionChange } from "./correction-domain";
import { FieldRows, StatusMessage } from "@/modules/workspace/feedback";
import { correctionChanges, localInputTime, type CorrectionDraft, type OriginalRecord } from "./correction-editor-domain";
type Inbox = Awaited<ReturnType<typeof correctionInbox>>;
const at = (value: Date | string) => dateTime(value);
function describe(event?: { eventType?: string; occurredAt?: Date | string }) {
  return event ? `${recordLabels[event.eventType ?? ""] ?? "기록"} ${event.occurredAt ? at(event.occurredAt) : ""}` : "이전 기록";
}
function ChangeDescription({ change, originals }: { change: CorrectionChange; originals: OriginalRecord[] }) {
  const before = originals.find(e => e.id === change.eventId);
  const [operation, text] = change.operation === "EXCLUDE" ? ["제외", describe(before)] : change.operation === "ADD" ? ["추가", describe(change)] : ["수정", `${describe(before)} → ${describe(change)}`];
  return <><span className="ws-change-op" data-operation={change.operation}>{operation}</span><span>{text}</span></>;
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
  const notices = <section className="ws-live-card" aria-label="승인 알림"><h2>알림{data ? ` · 미읽음 ${data.unreadCount}건` : ""}</h2>
      {data?.notifications.map(n => <p key={n.id}><a href={`#request-${n.requestId}`} onClick={() => setStatusFilter("")}>{n.title}</a> · {at(n.createdAt)} {n.readAt ? "읽음" : <button className="ws-secondary" disabled={busy} onClick={() => void mutate("read", { id: n.id })}>읽음 처리</button>}</p>)}
      {data?.notifications.length === 0 && <p>알림이 없습니다.</p>}
    </section>;
  const pendingCount = data?.requests.filter(r => r.status === "PENDING").length ?? 0;
  return <div className="ws-live"><h1>{mode === "admin" ? `근태 정정 승인${data ? ` · 승인 대기 ${pendingCount}건` : ""}` : "내 근태 정정 신청"}</h1><p>{mode === "admin" ? "대상 근무일과 신청 전후 기록을 비교하고 처리 사유를 입력하세요." : "실제 기록과 다른 시각을 수정하거나 누락·중복 기록을 정정하세요. 원본은 보존합니다."}</p>
    {mode === "employee" && returnTo && <Link href={safePersonalReturn(returnTo)}>이전 근태 조회로 돌아가기 →</Link>}
    {error && <StatusMessage tone="error" title="정정 처리 실패">{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}{!data && !error && <StatusMessage tone="loading">정정 정보를 불러오는 중입니다.</StatusMessage>}
    {mode !== "admin" && notices}
    {mode === "employee" && <section className="ws-live-card"><h2>정정할 근무 기록</h2>
      <form className="ws-correction-form" onChange={() => setPreview(null)} onSubmit={e => { e.preventDefault(); prepare(); }}>
        <fieldset disabled={busy} className="ws-correction-fields">
        <label>근무일<select aria-label="근무일" required value={sessionId} onChange={e => choose(data?.sessions.find(s => s.id === e.target.value))}><option value="">선택하세요</option>{data?.sessions.map(s => <option key={s.id} value={s.id}>{s.workDate}</option>)}</select></label>
        <CorrectionRecords draft={draft} onChange={setDraft} disabled={!sessionId} onAdd={() => setPreview(null)} />
        <label>신청 사유<textarea aria-label="신청 사유" required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="ws-correction-action" disabled={!sessionId}>변경 미리보기</button>
        </fieldset>
      </form>
      {preview && <section className="ws-correction-preview" aria-label="정정 변경 미리보기"><h3 ref={previewHeading} tabIndex={-1}>{preview.workDate} 변경 내용</h3><ul className="ws-row-list" aria-label="변경 내용">{preview.changes.map((change, i) => <li key={i}><ChangeDescription change={change} originals={baseline} /></li>)}</ul><FieldRows rows={[{ label: "신청 사유", value: preview.reason, wide: true }]} /><StatusMessage tone="info">승인 정책에 따라 반영하며, 정책 미정인 경우 반영을 보류합니다.</StatusMessage><div className="ws-inline-actions"><button className="ws-primary" disabled={busy} onClick={submit}>정정 신청</button><button className="ws-secondary" disabled={busy} onClick={() => setPreview(null)}>수정 계속하기</button></div></section>}
    </section>}
    <section aria-label="정정 요청 목록"><h2>정정 요청</h2>{mode === "admin" && <label>처리 상태<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">전체</option><option value="PENDING">처리 대기</option><option value="UNDECIDED">정책 미정</option><option value="DONE">처리 완료</option></select></label>}{data && requests?.map(r => { const history = data.history.filter(h => h.requestId === r.id); return <article className="ws-live-card" id={`request-${r.id}`} key={r.id}>
      <div className="ws-panel-heading"><h3>{r.employeeName} · 근무일 {r.workDate ?? "미확인"}</h3><span className={`ws-request-status ws-request-${r.status.toLowerCase()}`}>{displayValue(r.status)}</span></div>
      <FieldRows rows={[
        { label: "구분", value: r.approvalPolicy === directCorrectionPolicy ? "직권 정정" : "신청" },
        { label: r.approvalPolicy === directCorrectionPolicy ? "정정 일시" : "신청 일시", value: at(r.createdAt) },
        { label: r.approvalPolicy === directCorrectionPolicy ? "정정 사유" : "신청 사유", value: r.reason, wide: true },
        ...(history.length ? history.map(h => ({ label: `${displayValue(h.action)} · ${at(h.createdAt)}`, value: `${h.actorName}${h.reason ? ` · ${h.reason}` : ""}`, wide: true }))
          : r.decidedByName ? [{ label: "처리자", value: r.decidedByName }, ...(r.decisionReason ? [{ label: "처리 사유", value: r.decisionReason, wide: true }] : [])] : []),
      ]} />
      <section className="ws-request-detail" aria-label="요청 세부 내용"><h4>요청 세부 내용</h4>
        <div className="ws-request-detail-body">
          <div><h5>신청 전 기록</h5>{r.beforeEvents.length ? <ul aria-label="신청 전 기록">{r.beforeEvents.map(e => <li key={e.id}>{describe(e)}</li>)}</ul> : <p>신청 전 기록이 없습니다.</p>}</div>
          <div><h5>변경 내용</h5>{r.changes.length ? <ul aria-label="변경 내용">{r.changes.map((change, i) => <li key={i}><ChangeDescription change={change} originals={r.beforeEvents} /></li>)}</ul> : <p>변경 내용이 없습니다.</p>}</div>
        </div>
      </section>
      {r.status === "UNDECIDED" && <StatusMessage tone="warning" title="처리 기준 미정">신청 당시 승인 정책이 미정입니다. 관리자에게 처리 기준을 확인해 주세요.</StatusMessage>}
      {r.status === "APPROVED" && <StatusMessage tone="success">{mode === "admin" ? "근로시간 반영 완료 · 임금은 관리자 재계산이 필요합니다. 확정 정산은 별도 조정 검토 대상입니다." : "근로시간에 반영했습니다. 내 근태에서 결과를 확인할 수 있습니다."}</StatusMessage>}
      {mode === "admin" && r.status === "APPROVED" && r.workDate && <p><Link href={`/admin/settlements?employeeId=${encodeURIComponent(r.employeeId)}&month=${r.workDate.slice(0, 7)}`}>{r.employeeName} · {r.workDate.slice(0, 7)} 정산·별도 정정 검토 →</Link></p>}
      {mode === "admin" && data.canApprove && r.employeeId !== data.employeeId && ["PENDING", "UNDECIDED"].includes(r.status) && <div className="ws-live-filters"><label>처리 사유<input aria-label={`처리 사유 ${r.id}`} maxLength={2000} value={decisionReason[r.id] ?? ""} onChange={e => setDecisionReason(v => ({ ...v, [r.id]: e.target.value }))} /></label><button disabled={busy || r.status === "UNDECIDED" || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "APPROVED", reason: decisionReason[r.id] })}>승인</button><button className="ws-danger" disabled={busy || !decisionReason[r.id]?.trim()} onClick={() => void mutate("decide", { id: r.id, decision: "REJECTED", reason: decisionReason[r.id] })}>반려</button></div>}
    </article>; })}{requests?.length === 0 && <p>정정 요청이 없습니다.</p>}</section>
    {mode === "admin" && notices}
  </div>;
}
