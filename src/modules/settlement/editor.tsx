"use client";
import { useRef, useState } from "react";
import { dateTime } from "@/modules/dashboard/domain";
import Link from "next/link";
import { payrollReason, payrollWarningIssue } from "@/modules/payroll/reasons";
import { FieldRows, IssueGroup, StatusMessage, errorText } from "@/modules/workspace/feedback";
import { difference } from "./domain";
type PeriodView = Awaited<ReturnType<typeof import("./service").readFinalization>>;
type AdjustmentView = Awaited<ReturnType<typeof import("./service").readAdjustments>>;
type Review = Awaited<ReturnType<typeof import("./service").createReview>>;
type Result = ReturnType<typeof import("@/modules/payroll/engine").calculatePayroll>;
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "정산 처리에 실패했습니다.");
  return value;
}
const amount = (v: string | null) => v === null ? "미확정" : `${v}원`;
export function SettlementActions({ month, calculationId, employeeName, finalized, onSaved }: { month: string; calculationId?: string; employeeName?: string; finalized: boolean; onSaved: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<{ mode: "finalize" | "adjust"; month: string; calculationId?: string; employeeName?: string }>();
  const [period, setPeriod] = useState<PeriodView>(), [data, setData] = useState<AdjustmentView>(), [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [reason, setReason] = useState(""), [reversal, setReversal] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  function keyFor(payload: unknown) {
    const value = JSON.stringify(payload);
    if (submission.current?.payload !== value) submission.current = { payload: value, key: crypto.randomUUID() };
    return submission.current.key;
  }
  async function open(mode: "finalize" | "adjust") {
    if (mode !== "finalize" && target?.mode === mode && target.month === month && target.calculationId === calculationId) {
      dialog.current?.showModal(); return;
    }
    setTarget({ mode, month, calculationId, employeeName });
    setPeriod(undefined); setData(undefined); setReview(undefined); setReason(""); setReversal(""); setConfirmed(false); setError(""); setMessage(""); submission.current = null;
    dialog.current?.showModal(); setBusy(true);
    try {
      if (mode === "finalize") setPeriod(await request<PeriodView>(`/api/admin/settlements?month=${encodeURIComponent(month)}`));
      else setData(await request<AdjustmentView>(`/api/admin/settlements/${encodeURIComponent(calculationId!)}/adjustments`));
    } catch (e) { setError(errorText(e, "조회에 실패했습니다.")); }
    finally { setBusy(false); }
  }
  async function act(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { await work(); }
    catch (e) { setError(errorText(e, "처리에 실패했습니다.")); }
    finally { setBusy(false); }
  }
  async function compare() {
    if (!target?.calculationId) return;
    setReview(undefined); setReversal(""); submission.current = null;
    const base = `/api/admin/settlements/${encodeURIComponent(target.calculationId)}`;
    // Re-read the current ledger before generating a review; stale submissions still fail on the server.
    setData(await request<AdjustmentView>(`${base}/adjustments`));
    setReview(await request<Review>(`${base}/adjustment-reviews`, {}));
  }
  async function saveAdjustment(event: React.FormEvent) {
    event.preventDefault();
    if (!data || !target?.calculationId || !reason.trim()) return;
    await act(async () => {
      const base = `/api/admin/settlements/${encodeURIComponent(target.calculationId!)}`;
      if (reversal) {
        const payload = { reason, revision: data.revision, reversal };
        await request(`/api/admin/settlements/adjustments/${encodeURIComponent(reversal)}/reversals`, { reason, revision: data.revision, requestKey: keyFor(payload) });
        setMessage("정정 취소 기록을 추가했습니다. 원기록은 보존됩니다.");
      } else {
        if (!review) return;
        const payload = { reviewId: review.id, reason, revision: review.adjustmentRevision };
        await request(`${base}/adjustments`, { ...payload, requestKey: keyFor(payload) });
        setMessage("별도 정정을 기록했습니다. 실제 지급·공제는 실행하지 않습니다.");
      }
      setReview(undefined); setReversal(""); setReason(""); submission.current = null;
      setData(await request<AdjustmentView>(`${base}/adjustments`)); await onSaved();
    });
  }
  const snapshot = review?.snapshot as { result?: Result; sources?: { source: { id: string; workDate: string } }[] } | undefined;
  const originalResult = data?.calculation.inputSnapshot as { result?: Result } | undefined;
  const cancelled = new Set(data?.adjustments.map(a => a.reversalOf).filter(Boolean));
  return <>
    <div className="ws-inline-actions">
      <button className="ws-secondary" type="button" onClick={() => void open("finalize")}>월 정산 확정 검토</button>
      {calculationId && finalized && <button className="ws-primary" type="button" onClick={() => void open("adjust")}>선택 정산 별도 정정</button>}
    </div>
    <dialog ref={dialog} className="ws-config-dialog" aria-label={target?.mode === "finalize" ? "월 정산 확정" : "정산 별도 정정"} onCancel={e => { if (busy) e.preventDefault(); }}>
      <div className="ws-config-dialog-header"><h2>{target?.mode === "finalize" ? "월 정산 확정" : "정산 별도 정정"}</h2><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>닫기</button></div>
      <section className="ws-live-card ws-config">
        <p>{target?.mode === "finalize" ? `${target.month} · 저장된 최신 계산 대상 전체` : `${target?.employeeName ?? "선택 직원"} · ${data?.period.periodStart.slice(0, 7) ?? target?.month} · 확정 원정산 버전 ${data?.calculation.calculationVersion ?? "확인 중"}`}</p>
        {busy && <StatusMessage tone="loading">처리 중입니다.</StatusMessage>}{error && <StatusMessage tone="error" title="처리하지 못했습니다">{error}</StatusMessage>}{!busy && message && <StatusMessage tone="success">{message}</StatusMessage>}
        {target?.mode === "finalize" && period && <>
          <p>목록의 직원·검색 조건과 관계없이 아래 대상 전체를 확정합니다. 해당 월 재직 대상과 저장된 계산을 대조합니다.</p>
          {period.period?.status !== "FINALIZED" && <IssueGroup tone="error" title="확정 차단 사유" description="아래 사유를 해소해야 정산을 확정할 수 있습니다." issues={period.blockers.map(line => ({ title: line }))} />}
          {!period.targets.length ? <p>확정할 저장 계산이 없습니다.</p> : <ul className="ws-row-list" aria-label="확정 대상">{period.targets.map(t => <li key={t.calculationId} data-problem={t.status === "UNRESOLVED"}>
            <div className="ws-row-head"><strong>{t.name}</strong><span className="ws-chip">버전 {t.version}</span><span className={`ws-chip ${t.status === "UNRESOLVED" ? "ws-chip-warn" : "ws-chip-ok"}`}>{t.status === "FINALIZED" ? "확정" : t.status === "CALCULATED" ? "계산 완료" : "미확정"}</span></div>
            <FieldRows rows={[{ label: "세전 산정액", value: amount(t.total) }]} />
            <IssueGroup tone="error" title="미확정 사유" issues={t.reasons.map(code => ({ title: payrollReason(code) }))} />
          </li>)}</ul>}
          {period.period?.status === "FINALIZED" ? <p>이미 확정된 월입니다. 금액 변경은 별도 정정으로 처리하세요.</p> : <form onSubmit={e => { e.preventDefault(); void act(async () => {
            await request(`/api/admin/settlements/periods/${encodeURIComponent(period.period!.id)}/finalize`, { revision: period.revision, calculationIds: period.targets.map(t => t.calculationId) });
            setMessage("정산을 확정했습니다. 선택한 최신 버전과 확정 명세를 보존했습니다.");
            setPeriod(await request<PeriodView>(`/api/admin/settlements?month=${encodeURIComponent(target.month)}`)); await onSaved();
          }); }}>
            <label><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />대상 직원과 정산월·금액을 확인했습니다.</label>
            <button className="ws-primary" disabled={busy || !confirmed || !!period.blockers.length || !period.targets.length || period.targets.some(t => t.status !== "CALCULATED")} type="submit">대상 전체 정산 확정</button>
          </form>}
        </>}
        {target?.mode === "adjust" && data && <>
          <dl><dt>확정 원정산액</dt><dd>{amount(data.calculation.totalCalculatedPay)}</dd><dt>누적 별도 정정액</dt><dd>{amount(data.adjustmentTotal)}</dd><dt>정정 반영 합계</dt><dd>{amount(data.appliedTotal)}</dd></dl>
          <p>세전 산정액입니다. 감액 기록은 급여 공제·환수 승인이나 실제 지급 실행을 의미하지 않습니다.</p>
          {data.legacy ? <StatusMessage tone="warning" title="등록 보류">기존 조정 이력의 근거 검증이 필요하여 등록을 보류합니다.</StatusMessage> : <button className="ws-secondary" type="button" disabled={busy} onClick={() => void act(compare)}>최신 근거로 정정 비교 계산</button>}
          {review && <div aria-label="정정 비교 결과">
            <p>비교 산정액: {amount(review.comparisonAmount)} · 이번 차액: {amount(review.difference)} {review.difference?.startsWith("-") ? "(감액 산정)" : review.difference === "0" ? "(변경 없음)" : review.difference === null ? "" : "(추가 산정)"}</p>
            <p>이번 차액 = 비교 산정액 − (확정 원정산액 + 누적 별도 정정액)</p>
            <dl>{([ ["실제 연장 (분)", "overtimeMinutes"], ["야간 연장 (분)", "nightOvertimeMinutes"], ["포괄 포함 (분)", "includedOvertimeMinutes"], ["추가 대상 (분)", "payableOvertimeMinutes"], ["일반 임금", "regularPay"], ["고정수당", "fixedAllowance"], ["추가 지급액", "additionalOvertimePay"] ] as const).map(([label, key]) => <div key={key}><dt>{label} · 원정산 → 비교</dt><dd>{originalResult?.result?.[key] ?? "미확정"} → {snapshot?.result?.[key] ?? "미확정"}</dd></div>)}</dl>
            <IssueGroup tone="error" title="미확정 사유" description="미확정 사유로 등록을 보류합니다." issues={(snapshot?.result?.unresolvedReasons ?? []).map(r => ({ title: payrollReason(r) }))} />
            <IssueGroup tone="warning" title="근무·휴게 경고" description="기록된 실근로 기준으로 계산했습니다." issues={(snapshot?.result?.warnings ?? []).map(payrollWarningIssue)} />
            {snapshot?.sources?.map(({ source }) => <p key={source.id}><Link href={`/admin/attendance?employeeId=${encodeURIComponent(data.calculation.employeeId)}&workDate=${source.workDate}`}>{source.workDate} 근태 원본·승인 정정 근거 →</Link></p>)}
            <details><summary>계산 근거 기술 상세</summary><pre className="ws-live-json">{JSON.stringify(review.snapshot, null, 2)}</pre></details>
          </div>}
          <h3>별도 정정 이력</h3>
          {data.adjustments.length ? <ul className="ws-row-list" aria-label="별도 정정 이력">{data.adjustments.map(a => <li key={a.id}>
            <div className="ws-row-head"><strong>{a.kind === "REVERSAL" ? "정정 취소 기록" : a.kind === "DIFFERENCE" ? "별도 정정" : "기존 조정"}</strong>{cancelled.has(a.id) && <span className="ws-chip ws-chip-warn">취소 기록 있음</span>}</div>
            <FieldRows rows={[{ label: "금액", value: amount(a.amount) }, { label: "처리자", value: a.actorName }, { label: "일시", value: dateTime(a.createdAt) }, { label: "사유", value: a.reason, wide: true }]} />
            {a.kind === "DIFFERENCE" && !cancelled.has(a.id) && !data.legacy && <button className="ws-secondary" type="button" disabled={busy} onClick={() => { setReversal(a.id); setReview(undefined); setReason(""); setMessage(""); submission.current = null; }}>이 기록 정정 취소</button>}
            <details><summary>기록 근거 기술 상세</summary><pre className="ws-live-json">{JSON.stringify(a.basisSnapshot, null, 2)}</pre></details>
          </li>)}</ul> : <p>등록된 별도 정정이 없습니다.</p>}
          {(reversal || review) && <form className="ws-correction-fields" onSubmit={saveAdjustment}>
            {reversal && <p>취소 대상: {data.adjustments.find(a => a.id === reversal)?.reason} · 반대 부호 {amount(difference("0", data.adjustments.find(a => a.id === reversal)?.amount ?? "0", "0"))}. 원기록을 보존하고 반대 금액을 기록합니다.</p>}
            <label>{reversal ? "취소 사유" : "정정 사유"}<textarea aria-label={reversal ? "취소 사유" : "정정 사유"} required maxLength={2000} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
            <button className="ws-primary" type="submit" disabled={busy || data.legacy || !reason.trim() || (!reversal && (review?.difference === null || review?.difference === "0"))}>{reversal ? "정정 취소 기록" : "별도 정정 기록"}</button>
          </form>}
        </>}
        {error && <button className="ws-secondary" type="button" disabled={busy} onClick={() => void act(async () => {
          if (target?.mode === "finalize") setPeriod(await request<PeriodView>(`/api/admin/settlements?month=${encodeURIComponent(target.month)}`));
          else if (target?.calculationId) setData(await request<AdjustmentView>(`/api/admin/settlements/${encodeURIComponent(target.calculationId)}/adjustments`));
          setReview(undefined); setReversal("");
        })}>현재 상태 다시 조회 · 사유 유지</button>}
      </section>
    </dialog>
  </>;
}
