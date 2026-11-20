"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { recordLabels } from "@/modules/calendar/personal-ui";
import { correctionChanges, localInputTime, type CorrectionDraft, type OriginalRecord } from "./correction-editor-domain";
import { CorrectionRecords } from "./correction-records";
import { createAttendanceRequestId } from "./request-id";
import { StatusMessage } from "@/modules/workspace/feedback";

const endpoint = "/api/attendance/direct-correction";
type Month = { month: string; finalized?: boolean };
type Totals = { actual: number; breaks: number; overtime: number | null; provisional: boolean };
type Baseline = { employeeName: string; sessionId: string | null; originals: OriginalRecord[]; events: OriginalRecord[] };
type Review = { review: string; before: OriginalRecord[]; after: OriginalRecord[]; beforeTotals: Totals | null; afterTotals: Totals | null; months: Month[] };

async function readResponse(response: Response) {
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}

function EventList({ title, events, totals }: { title: string; events: OriginalRecord[]; totals?: Totals | null }) {
  const minutes = (n: number | null) => n === null ? "미확정" : `${Number(n.toFixed(2))}분`;
  return <section aria-label={title}><h4>{title}</h4>
    {events.length ? <ul>{events.map(e => <li key={e.id}>{recordLabels[e.eventType]} · {new Date(e.occurredAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</li>)}</ul> : <p>기록이 없습니다.</p>}
    {totals && <p>실근로 {minutes(totals.actual)} · 휴게 {minutes(totals.breaks)} · 연장 {minutes(totals.overtime)}{totals.provisional && " · 잠정"}</p>}
  </section>;
}

export function DirectCorrectionEditor({ employeeId, workDate, canViewPayroll, onSaved }: {
  employeeId: string; workDate: string; canViewPayroll: boolean; onSaved: () => Promise<void>;
}) {
  const [baseline, setBaseline] = useState<Baseline>();
  const [draft, setDraft] = useState<CorrectionDraft[]>([]);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<Review>();
  const [saved, setSaved] = useState<Month[]>();
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
  const [requestId, setRequestId] = useState("");
  const [needsReload, setNeedsReload] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${endpoint}?${new URLSearchParams({ employeeId, workDate })}`, { signal: controller.signal, cache: "no-store" })
      .then(readResponse).then((result: Baseline) => {
        if (controller.signal.aborted) return;
        setBaseline(result);
        setDraft(result.events.length ? result.events.map(event => ({ ...event, time: localInputTime(event.occurredAt), exclude: false })) :
          [{ eventType: "CLOCK_IN", time: "", exclude: false }, { eventType: "CLOCK_OUT", time: "", exclude: false }]);
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [employeeId, workDate, attempt]);

  async function submit() {
    if (busy || !baseline) return;
    setBusy(true); setError("");
    const id = requestId || createAttendanceRequestId();
    setRequestId(id);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        employeeId, workDate, sessionId: baseline.sessionId, requestId: id, reason,
        changes: correctionChanges(baseline.events, draft), ...(review ? { review: review.review } : { preview: true }),
      }) });
      if (response.status === 409) {
        setReview(undefined);
        const result = await response.json();
        if (result.error === "근무 기록이 변경되었습니다. 다시 불러오세요.") setNeedsReload(true);
        throw new Error(result.error);
      }
      const result = await readResponse(response);
      if (result.saved) {
        setSaved(result.months);
        await onSaved();
      } else setReview(result);
    } catch (e) { setError(e instanceof Error ? e.message : "정정을 처리하지 못했습니다."); }
    finally { setBusy(false); }
  }
  const months = saved ?? review?.months;
  return <section className="ws-live-card">
    {error && <StatusMessage tone="error" title="정정하지 못했습니다">{error}</StatusMessage>}
    {needsReload && <button type="button" className="ws-secondary" onClick={() => {
      setNeedsReload(false); setBaseline(undefined); setReview(undefined); setRequestId(""); setError(""); setAttempt(v => v + 1);
    }}>기록 다시 불러오기</button>}
    {!baseline && (error ? <button type="button" className="ws-secondary" onClick={() => { setError(""); setAttempt(v => v + 1); }}>다시 조회</button> : <StatusMessage tone="loading">근무 기록을 불러오는 중입니다.</StatusMessage>)}
    {baseline && <p><strong>{baseline.employeeName} · {workDate}</strong> · 서울 시간</p>}
    {saved && <StatusMessage tone="success">직권 정정을 저장했습니다.</StatusMessage>}
    {baseline && !saved && <form className="ws-correction-form" onChange={() => setReview(undefined)} onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset className="ws-correction-fields" disabled={busy}>
        <details><summary>원본 이벤트 보기</summary><EventList title="원본 이벤트" events={baseline.originals} /></details>
        <CorrectionRecords draft={draft} onChange={updater => { setReview(undefined); setDraft(updater); }} />
        <label>정정 사유<textarea required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {review && <div className="ws-correction-preview" aria-label="직권 정정 검토">
          <EventList title="현재 반영 기록" events={review.before} totals={review.beforeTotals} />
          <EventList title="정정 후 기록" events={review.after} totals={review.afterTotals} />
        </div>}
        <button className="ws-primary" disabled={needsReload}>{busy ? "처리 중…" : review ? "직권 반영" : "변경 검토"}</button>
      </fieldset>
    </form>}
    {months?.length ? <ul aria-label="영향받는 정산월">{months.map(({ month, finalized }) => <li key={month}>{canViewPayroll ?
      <Link href={`/admin/settlements?${new URLSearchParams({ month, employeeId })}`}>{month} {finalized ? "차액 검토" : "정산 재계산"}</Link> : month}</li>)}</ul> : null}
  </section>;
}
