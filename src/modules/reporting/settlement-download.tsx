"use client";

import { useState } from "react";
import type { ListFilters } from "@/modules/workspace/management-ui";
import { StatusMessage } from "@/modules/workspace/feedback";

export function SettlementDownload({ month, employeeId, filters, disabled }: {
  month: string;
  employeeId?: string;
  filters: ListFilters;
  disabled: boolean;
}) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function download(format: "summary" | "detail") {
    setDownloading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/payroll/reports/export", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, employeeId, ...filters, format }),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.error ?? "정산 Excel을 다운로드하지 못했습니다.");
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `정산_${format === "summary" ? "요약" : "상세구간"}_${month}.xlsx`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "정산 Excel을 다운로드하지 못했습니다.");
    } finally {
      setDownloading(false);
    }
  }

  return <>
    <div className="ws-inline-actions">
      <button className="ws-secondary" type="button" disabled={disabled || downloading} onClick={() => void download("summary")}>요약 Excel</button>
      <button className="ws-secondary" type="button" disabled={disabled || downloading} onClick={() => void download("detail")}>상세 구간 Excel</button>
      <span>{disabled ? "내보낼 정산 결과가 없거나 조회 중입니다. 계산 후 조회하면 사용할 수 있습니다." : `${month} · 적용 조건의 전체 결과`}</span>
    </div>
    {downloading && <StatusMessage tone="loading">정산 Excel 생성 중입니다.</StatusMessage>}
    {error && <StatusMessage tone="error" title="Excel을 내려받지 못했습니다">{error}</StatusMessage>}
  </>;
}
