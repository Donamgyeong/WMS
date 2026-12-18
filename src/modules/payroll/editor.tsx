"use client";
import { useEffect, useRef, useState } from "react";
import type { CompensationData } from "./service";
import { StatusMessage } from "@/modules/workspace/feedback";
import { HourInput } from "@/modules/policy/hour-input";
import { minutesToHours } from "@/modules/policy/units";
export type ContractRequest = { employeeId: string; nonce: number };
export function CompensationEditor({ employees, onSaved, initialEmployeeId = "", request }: { request?: ContractRequest; initialEmployeeId?: string; employees: { id: string; name: string; department: string }[]; onSaved: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [data, setData] = useState<CompensationData>();
  const [previousId, setPreviousId] = useState("");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [baseSalary, setBaseSalary] = useState(""), [standardHours, setStandardHours] = useState("209"), [included, setIncluded] = useState("960"), [weekly, setWeekly] = useState("2400");
  const [reason, setReason] = useState("");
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
  // 목록 행에서 요청한 직원으로 편집 모달을 연다.
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => { setData(undefined); setEmployeeId(request.employeeId); reset(); setReload(n => n + 1); dialog.current?.showModal(); }, 0);
    return () => clearTimeout(timer);
  }, [request]);
  const rows = data?.contracts ?? [];
  const previous = rows.find(r => r.id === previousId);
  const affected = data?.periods.filter(p => from && p.to > from && (!to || p.from < to)) ?? [];
  function reset() { setPreviousId(""); setFrom(""); setTo(""); setBaseSalary(""); setStandardHours("209"); setIncluded("960"); setWeekly("2400"); setReason(""); setError(""); setNotice(""); }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!data || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/payroll/employees/${encodeURIComponent(employeeId)}/compensation/contracts${previousId ? `/${encodeURIComponent(previousId)}/changes` : ""}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: data.revision, effectiveFrom: from, effectiveTo: to || null, reason, baseSalary, standardHours, includedOvertimeMinutes: included, weeklyScheduledMinutes: weekly }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNotice("저장했습니다. 기존 이력과 확정 정산을 보존했습니다.");
      setData(undefined); setReload(n => n + 1); setPreviousId(""); setFrom(""); setTo(""); setBaseSalary(""); setStandardHours("209"); setIncluded("960"); setWeekly("2400"); setReason("");
      await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "저장에 실패했습니다."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <div className="ws-inline-actions"><button type="button" onClick={() => dialog.current?.showModal()}>신규 계약</button></div>
    <dialog ref={dialog} className="ws-config-dialog" aria-label="계약 등록·새 버전 생성" onCancel={e => { if (busy) e.preventDefault(); }}>
      <div className="ws-config-dialog-header"><h2>계약 등록·새 버전 생성</h2><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>닫기</button></div>
      <section className="ws-live-card ws-config" aria-label="계약 편집">
        <form onSubmit={save}>
          <fieldset disabled={busy} className="ws-compensation-fields ws-config-fields">
            <label>대상 직원<select required value={employeeId} onChange={e => { setData(undefined); setEmployeeId(e.target.value); reset(); }}><option value="">직원 선택</option>{employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label>
            <label>계약 버전 대상<select disabled={!data} value={previousId} onChange={e => { const r = rows.find(r => r.id === e.target.value); setPreviousId(e.target.value); setTo(r?.effectiveTo ?? ""); setFrom(""); const w = r?.weeklyScheduledMinutes ?? 2400; setBaseSalary(r?.baseSalary ?? ""); setWeekly(String(w)); setStandardHours(r?.monthlyStandardHours ? String(Number((Number(r.monthlyStandardHours) * 2400 / w).toFixed(6))) : "209"); setIncluded(String(Math.round((r?.includedOvertimeMinutes ?? 960) * 2400 / w))); setNotice(""); }}><option value="">신규 등록</option>{rows.map(r => <option key={r.id} value={r.id}>{r.effectiveFrom} ~ {r.effectiveTo ?? "무기한"} 새 버전</option>)}</select></label>
            <label>적용 시작일<input required type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
            <label>적용 종료일 (제외)<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            <label>월 고정급여 (원, 기본급 + 고정 연장근로수당)<input required inputMode="decimal" pattern="[0-9]+(\.[0-9]+)?" value={baseSalary} onChange={e => setBaseSalary(e.target.value)} /></label>
            <label>월 통상임금 산정 기준시간 (시간, 주 5일 기준, 소정근로·주휴 포함)<input required inputMode="decimal" pattern="[0-9]+(\.[0-9]+)?" value={standardHours} onChange={e => setStandardHours(e.target.value)} /></label>
            <label>고정 연장근로시간 (시간/월, 주 5일 기준)<HourInput name="includedOvertimeMinutes" minutes={included} max={744} required onChange={setIncluded} /></label>
            <label>주 소정근로시간 (시간, 주 5일은 40)<HourInput name="weeklyScheduledMinutes" minutes={weekly} min={1 / 60} max={40} required onChange={setWeekly} /></label>
            <p>기본 시급 = 월 고정급여 ÷ (기준시간 + 고정 연장시간 × 1.5), 연장 시급 = 기본 시급 × 1.5입니다. 월 고정급여는 기본급과 고정 연장근로수당의 합이며 연장이 고정 연장시간을 넘으면 초과분을 추가 지급합니다. 야간 연장은 정책의 추가 가산이 더해지고, 입사·퇴사·무급휴가·결근은 기본급을 일할 계산합니다. 파트타임은 주 소정근로시간 비율(예: 주 24시간 = 60%)로 기준시간·고정 연장시간을 환산해 저장합니다.</p>
            <label>등록·변경 사유<textarea required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
            {from && <div className="ws-live-note"><p>저장 예정: {from} ~ {to || "무기한"} · 월 고정급여 {baseSalary || "미입력"}원 · 기준시간 {standardHours || "미입력"}시간 · 고정 연장 {minutesToHours(included) || "미입력"}시간 · 주 소정 {minutesToHours(weekly) || "미입력"}시간</p>{previous && <p>기존 {previous.effectiveFrom} ~ {previous.effectiveTo ?? "무기한"} 이력의 종료일을 {from}로 변경합니다.</p>}<p>영향받는 저장 계산 {affected.length}건 (확정 {affected.filter(p => p.status === "FINALIZED").length}건). 계산 결과는 자동 갱신되지 않으며 별도 재계산·조정 검토가 필요합니다.</p></div>}
            <p>종료일은 제외합니다. 계약 입력으로 정산이 확정되지 않습니다. 미확정 금액은 0원이 아닙니다.</p>
            <div className="ws-inline-actions"><button disabled={!data || busy} type="submit">{busy ? "저장 중…" : previousId ? "새 계약 버전 저장" : "계약 등록"}</button><button type="button" onClick={() => { setError(""); setData(undefined); setReload(n => n + 1); }}>최신 이력 다시 조회</button></div>
          </fieldset>
        </form>
        {employeeId && !data && !error && <StatusMessage tone="loading">이력 조회 중입니다.</StatusMessage>}{error && <StatusMessage tone="error" title="처리하지 못했습니다">{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}
      </section>
    </dialog>
  </>;
}
