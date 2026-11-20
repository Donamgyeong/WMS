"use client";
import { useEffect, useRef, useState } from "react";
import type { CompensationData } from "./service";
import { StatusMessage } from "@/modules/workspace/feedback";
import { toExclusiveEnd, toInclusiveEnd } from "@/shared/time/inclusive-end";
export function CompensationEditor({ employees, onSaved, initialEmployeeId = "" }: { initialEmployeeId?: string; employees: { id: string; name: string; department: string }[]; onSaved: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [data, setData] = useState<CompensationData>();
  const [previousId, setPreviousId] = useState("");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [amount, setAmount] = useState(""), [reason, setReason] = useState("");
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!employeeId) return;
    const controller = new AbortController();
    fetch(`/api/admin/payroll/employees/${encodeURIComponent(employeeId)}/compensation`, { cache: "no-store", signal: controller.signal }).then(async r => { const v = await r.json(); if (!r.ok) throw new Error(v.error); if (!controller.signal.aborted) setData(v); }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [employeeId, reload]);
  const rows = data?.contracts ?? [];
  const previous = rows.find(r => r.id === previousId);
  const storedTo = toExclusiveEnd(to);
  const affected = data?.periods.filter(p => from && p.to > from && (!storedTo || p.from < storedTo)) ?? [];
  function reset() { setPreviousId(""); setFrom(""); setTo(""); setAmount(""); setHourlyRate(""); setReason(""); setError(""); setNotice(""); }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!data || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/payroll/employees/${encodeURIComponent(employeeId)}/compensation/contracts${previousId ? `/${encodeURIComponent(previousId)}/changes` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: data.revision, effectiveFrom: from, effectiveTo: to || null, reason, hourlyRate, fixedOvertimeAllowance: amount || null }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNotice("저장했습니다. 기존 이력과 확정 정산을 보존했습니다.");
      setData(undefined); setReload(n => n + 1); setPreviousId(""); setFrom(""); setTo(""); setAmount(""); setHourlyRate(""); setReason("");
      await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "저장에 실패했습니다."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <div className="ws-inline-actions"><button type="button" onClick={() => dialog.current?.showModal()}>계약 등록·새 버전 생성</button></div>
    <dialog ref={dialog} className="ws-config-dialog" aria-label="계약 등록·새 버전 생성" onCancel={e => { if (busy) e.preventDefault(); }}>
      <div className="ws-config-dialog-header"><h2>계약 등록·새 버전 생성</h2><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>닫기</button></div>
      <section className="ws-live-card ws-config" aria-label="계약 편집">
        <form onSubmit={save}>
          <fieldset disabled={busy} className="ws-compensation-fields ws-config-fields">
            <label>대상 직원<select required value={employeeId} onChange={e => { setData(undefined); setEmployeeId(e.target.value); reset(); }}><option value="">직원 선택</option>{employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label>
            <label>계약 버전 대상<select disabled={!data} value={previousId} onChange={e => { const r = rows.find(r => r.id === e.target.value); setPreviousId(e.target.value); setTo(toInclusiveEnd(r?.effectiveTo) ?? ""); setFrom(""); setHourlyRate(r?.hourlyRate ?? ""); setAmount(r?.fixedOvertimeAllowance ?? ""); setNotice(""); }}><option value="">신규 등록</option>{rows.map(r => <option key={r.id} value={r.id}>{r.effectiveFrom} ~ {toInclusiveEnd(r.effectiveTo) ?? "무기한"} 새 버전</option>)}</select></label>
            <label>적용 시작일<input required type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
            <label>적용 종료일<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            <label>계약 시급 (원)<input required inputMode="decimal" pattern="[0-9]+(\.[0-9]+)?" value={hourlyRate} onChange={e => setHourlyRate(e.target.value)} /></label>
            <label>고정 연장수당 (원, 미입력 시 0원)<input inputMode="decimal" pattern="[0-9]+(\.[0-9]+)?" value={amount} onChange={e => setAmount(e.target.value)} /></label>
            <p>월 포괄 포함시간 960분 · 배정·차감 정책 및 법정수당 비교 정책: 미정</p>
            <label>등록·변경 사유<textarea required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
            {from && <div className="ws-live-note"><p>저장 예정: {from} ~ {to || "무기한"} · 계약 시급 {hourlyRate || "미입력"}원 · 고정 연장수당 {amount || "0"}원</p>{previous && <p>기존 {previous.effectiveFrom} ~ {toInclusiveEnd(previous.effectiveTo) ?? "무기한"} 이력의 종료일을 {toInclusiveEnd(from)}로 변경합니다.</p>}<p>영향받는 저장 계산 {affected.length}건 (확정 {affected.filter(p => p.status === "FINALIZED").length}건). 계산 결과는 자동 갱신되지 않으며 별도 재계산·조정 검토가 필요합니다.</p></div>}
            <p>계약 입력으로 정산이 확정되지 않습니다. 미확정 금액은 0원이 아닙니다.</p>
            <div className="ws-inline-actions"><button disabled={!data || busy} type="submit">{busy ? "저장 중…" : previousId ? "새 계약 버전 저장" : "계약 등록"}</button><button type="button" onClick={() => { setError(""); setData(undefined); setReload(n => n + 1); }}>최신 이력 다시 조회</button></div>
          </fieldset>
        </form>
        {employeeId && !data && !error && <StatusMessage tone="loading">이력 조회 중입니다.</StatusMessage>}{error && <StatusMessage tone="error" title="처리하지 못했습니다">{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}
      </section>
    </dialog>
  </>;
}
