"use client";
import { useState } from "react";
import { StatusMessage, errorText } from "@/modules/workspace/feedback";

/** 조회한 직원 한 명만 계산한다. 전체 조직 계산과 분리해 대상·정산월을 표시한다. */
export function EmployeeCalculate({ employeeId, employeeName, month, eligible, onSaved }: { employeeId: string; employeeName: string; month: string; eligible: boolean; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  async function calculate() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/payroll/calculations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId, month }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setMessage(value.replayed ? `${employeeName} · ${month} 기존 결과와 동일합니다.` : `${employeeName} · ${month} 계산을 완료했습니다.`);
      await onSaved();
    } catch (e) { setError(errorText(e, "계산 요청에 실패했습니다.")); }
    finally { setBusy(false); }
  }
  return <div className="ws-inline-actions">
    <button className="ws-primary" type="button" disabled={busy || !eligible} onClick={() => void calculate()}>{busy ? "계산 중…" : `${employeeName} 계산 (${month})`}</button>
    {!eligible && <small>임금 계산 대상이 아닌 직원입니다.</small>}
    {message && <StatusMessage tone="success">{message}</StatusMessage>}{error && <StatusMessage tone="error" title="계산 요청 실패">{error}</StatusMessage>}
  </div>;
}
