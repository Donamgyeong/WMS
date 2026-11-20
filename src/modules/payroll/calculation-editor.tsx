"use client";
import { useState } from "react";
import { payrollReason, payrollWarningIssue } from "./reasons";
import { IssueGroup, StatusMessage, errorText } from "@/modules/workspace/feedback";

type CalculationResult = { replayed: boolean; version: number; unresolved: boolean; total?: string; reasons: string[]; warnings: { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }[] };
export function PayrollCalculationEditor({ employees, onSaved, initialEmployeeId = "", initialMonth }: { initialEmployeeId?: string; initialMonth?: string; employees: { id: string; name: string; department: string }[]; onSaved: () => Promise<void> }) {
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [month, setMonth] = useState(() => initialMonth ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 7));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<CalculationResult | null>(null);
  async function calculate(event: React.FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/admin/payroll/calculations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId, month }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error);
      const c = data.calculation;
      const warnings = (data.result?.warnings ?? c.inputSnapshot?.result?.warnings ?? []) as { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }[];
      setResult({ replayed: Boolean(data.replayed), version: c.calculationVersion, unresolved: c.status === "UNRESOLVED", total: c.totalCalculatedPay, reasons: (c.unresolvedReasons ?? []) as string[], warnings });
      await onSaved();
    } catch (e) { setError(errorText(e, "계산에 실패했습니다.")); }
    finally { setBusy(false); }
  }
  return <section className="ws-live-card ws-config" aria-label="월 임금 계산"><h2>월 임금 계산</h2><p>등록된 정책·계약과 원본 근태로 계산합니다. 이전 버전은 보존하며, 미정 정책과 누락 입력은 미확정으로 표시합니다.</p><form onSubmit={calculate}><fieldset className="ws-config-fields" disabled={busy}><label>계산 직원<select required value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">선택하세요</option>{employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label><label>정산월<input type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label><div className="ws-config-actions"><button type="submit">{busy ? "계산 중…" : "월 임금 계산·저장"}</button></div></fieldset></form>{error && <StatusMessage tone="error" title="계산하지 못했습니다">{error}</StatusMessage>}{result && <div className="ws-result" aria-label="계산 결과">
    <StatusMessage tone={result.unresolved ? "warning" : "success"} title={result.replayed ? "동일 입력의 기존 계산입니다." : "계산을 저장했습니다."}>{result.unresolved ? "미확정 사유를 해소한 뒤 다시 계산하세요. 미확정 금액은 0원이 아닙니다." : `세전 근로 산정액 ${result.total}원 (기본 + 고정수당 + 추가 지급액)`}</StatusMessage>
    <div className="ws-result-head"><span className="ws-chip">버전 v{result.version}</span><span className={`ws-chip ${result.unresolved ? "ws-chip-warn" : "ws-chip-ok"}`}>{result.unresolved ? "미확정" : "계산 완료"}</span></div>
    <IssueGroup tone="error" title="미확정 사유" issues={result.reasons.map(code => ({ title: payrollReason(code) }))} />
    <IssueGroup tone="warning" title="근무·휴게 경고" description="기록된 실근로 기준으로 계산했습니다." issues={result.warnings.map(payrollWarningIssue)} />
  </div>}<p>총액은 기록된 근로의 세전 산정액입니다. 유급휴가·휴일의 비근로 보수, 세금·공제 및 실수령액은 포함하지 않습니다.</p></section>;
}
