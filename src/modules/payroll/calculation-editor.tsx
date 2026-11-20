"use client";
import { useState } from "react";
import { payrollReason, payrollWarning } from "./reasons";
export function PayrollCalculationEditor({ employees, onSaved, initialEmployeeId = "", initialMonth }: { initialEmployeeId?: string; initialMonth?: string; employees: { id: string; name: string; department: string }[]; onSaved: () => Promise<void> }) {
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [month, setMonth] = useState(() => initialMonth ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 7));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  async function calculate(event: React.FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/payroll/calculations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId, month }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error);
      const c = data.calculation;
      const warnings = (data.result?.warnings ?? c.inputSnapshot?.result?.warnings ?? []) as { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }[];
      setMessage(`${data.replayed ? "동일 입력의 기존 계산입니다." : "계산을 저장했습니다."} v${c.calculationVersion} · ${c.status === "UNRESOLVED" ? `미확정: ${(c.unresolvedReasons as string[]).map(payrollReason).join(" ")}` : `세전 근로 산정액 ${c.totalCalculatedPay}원 (기본 + 고정수당 + 추가 지급액)`}${warnings.length ? ` · 경고: ${warnings.map(payrollWarning).join(" ")}` : ""}`);
      await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "계산에 실패했습니다."); }
    finally { setBusy(false); }
  }
  return <section className="ws-live-card ws-config" aria-label="월 임금 계산"><h2>월 임금 계산</h2><p>등록된 정책·계약과 원본 근태로 계산합니다. 이전 버전은 보존하며, 미정 정책과 누락 입력은 미확정으로 표시합니다.</p><form onSubmit={calculate}><fieldset className="ws-config-fields" disabled={busy}><label>계산 직원<select required value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">선택하세요</option>{employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label><label>정산월<input type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label><div className="ws-config-actions"><button type="submit">{busy ? "계산 중…" : "월 임금 계산·저장"}</button></div></fieldset></form>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}<p>총액은 기록된 근로의 세전 산정액입니다. 유급휴가·휴일의 비근로 보수, 세금·공제 및 실수령액은 포함하지 않습니다.</p></section>;
}
