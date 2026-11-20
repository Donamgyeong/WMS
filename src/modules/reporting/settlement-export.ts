import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { asc, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs, payrollAdjustments, payrollCalculations, payrollLineItems } from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { payrollReason } from "@/modules/payroll/reasons";
import { objectBody, requiredText, SettlementError, sumAmounts } from "@/modules/settlement/domain";
import { parseManagementQuery } from "@/modules/workspace/management-domain";
import { getManagement } from "@/modules/workspace/management-service";
import { displayValue, matchesList, monthRange, settlementListTitle, settlementStatuses } from "@/modules/workspace/management-ui";
import { createSettlementWorkbook, type ReportCell, type SettlementWorkbookData } from "./settlement-workbook";

const maxCalculations = 2_000;
const maxDetailRows = 20_000;
const maxFileBytes = 12 * 1024 * 1024;

export function parseSettlementExport(body: unknown) {
  const input = objectBody(body, ["month", "employeeId", "department", "search", "status", "format"]);
  const month = requiredText(input.month, "정산월", 7);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new SettlementError(400, "정산월을 확인하세요.");
  const optional = (value: unknown, label: string, max: number) => value === undefined || value === "" ? "" : requiredText(value, label, max);
  const employeeId = optional(input.employeeId, "직원", 100);
  const filters = {
    department: optional(input.department, "부서", 100),
    search: typeof input.search === "string" && !input.search.trim() ? "" : optional(input.search, "검색어", 254),
    status: optional(input.status, "상태", 20),
  };
  if (filters.status && !settlementStatuses.some(status => status === filters.status)) throw new SettlementError(400, "정산 상태를 확인하세요.");
  if (input.format !== "summary" && input.format !== "detail") throw new SettlementError(400, "Excel 형식을 확인하세요.");
  const format: SettlementWorkbookData["format"] = input.format;
  const query = parseManagementQuery(new URLSearchParams({ ...monthRange(month), ...(employeeId ? { employeeId } : {}) }));
  return { month, format, query, filters };
}

const timeFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "medium" });
const timestamp = (value?: string | Date | null) => value && Number.isFinite(new Date(value).getTime()) ? timeFormat.format(new Date(value)) : null;
const flag = (value?: boolean | null) => value == null ? "미확정" : value ? "예" : "아니오";
const decimal = (value: string | null): ReportCell => {
  if (value === null) return null;
  // Excel stores up to 15 significant decimal digits. Preserve longer values verbatim.
  const digits = value.replace(/^-/, "").replace(".", "").replace(/^0+|0+$/g, "");
  const numeric = Number(value);
  return digits.length <= 15 && Number.isFinite(numeric) && (numeric !== 0 || !digits) ? numeric : value;
};

export async function exportSettlement(actor: Principal, input: ReturnType<typeof parseSettlementExport>) {
  authorize(actor, "ADMIN");
  const db = getDb();
  const { query, filters, format, month } = input;
  const generatedAt = new Date();
  const report = await db.transaction(async tx => {
    const data = await getManagement(actor, "admin", "admin-settlements", query, tx);
    const department = data.departments.find(item => item.id === filters.department);
    if (filters.department && filters.department !== "unassigned" && !department) throw new SettlementError(400, "부서를 확인하세요.");
    const rows = data.sections.find(section => section.title === settlementListTitle)!.rows.filter(row => matchesList(row, filters, data.employees));
    if (!rows.length) throw new SettlementError(404, "적용 조건에 내보낼 정산이 없습니다.");
    if (rows.length > maxCalculations) throw new SettlementError(413, "정산 건수가 많습니다. 직원 또는 부서 조건을 좁혀 주세요.");

    const ids = rows.map(row => row.id);
    const calculations = await tx.select().from(payrollCalculations).where(inArray(payrollCalculations.id, ids));
    const adjustments = await tx.select().from(payrollAdjustments).where(inArray(payrollAdjustments.payrollCalculationId, ids)).orderBy(asc(payrollAdjustments.createdAt), asc(payrollAdjustments.id)).limit(maxDetailRows + 1);
    const lines = format === "detail" ? await tx.select().from(payrollLineItems).where(inArray(payrollLineItems.payrollCalculationId, ids)).orderBy(asc(payrollLineItems.id)).limit(maxDetailRows + 1) : [];
    if (lines.length + adjustments.length > maxDetailRows) throw new SettlementError(413, "정산 상세 건수가 많습니다. 직원 또는 부서 조건을 좁혀 주세요.");

    const calculationById = new Map(calculations.map(calculation => [calculation.id, calculation]));
    const people = new Map(data.employees.map(person => [person.id, person]));
    const amounts = new Map<string, string[]>();
    for (const adjustment of adjustments) {
      const values = amounts.get(adjustment.payrollCalculationId) ?? [];
      values.push(adjustment.amount);
      amounts.set(adjustment.payrollCalculationId, values);
    }

    const summaries = rows.map(row => {
      const c = calculationById.get(row.id)!;
      const person = people.get(c.employeeId)!;
      const adjusted = c.status === "FINALIZED" ? sumAmounts(amounts.get(c.id) ?? []) : null;
      const total = adjusted !== null && c.totalCalculatedPay !== null ? sumAmounts([c.totalCalculatedPay, adjusted]) : null;
      return {
        calculationId: c.id, version: c.calculationVersion,
        cells: [person.name, person.department, displayValue(c.status), c.calculationVersion,
          decimal(c.regularMinutes), decimal(c.overtimeMinutes), decimal(c.nightOvertimeMinutes), decimal(c.includedOvertimeMinutes), decimal(c.payableOvertimeMinutes),
          decimal(c.regularPay), decimal(c.fixedAllowancePay), decimal(c.additionalOvertimePay), decimal(c.totalCalculatedPay), decimal(adjusted), decimal(total),
          c.unresolvedReasons.map(payrollReason).join(" · "), row.cells[10] === "—" ? null : row.cells[10], c.id],
      };
    });
    const sourceDates = new Map(calculations.map(c => {
      const snapshot = c.inputSnapshot as { sources?: { source?: { id: string; workDate: string } }[] } | null;
      return [c.id, new Map((snapshot?.sources ?? []).flatMap(entry => entry.source ? [[entry.source.id, entry.source.workDate] as const] : []))];
    }));
    const lineRows = lines.map(line => {
      const c = calculationById.get(line.payrollCalculationId)!;
      const basis = (line.basisSnapshot ?? {}) as { sourceSessionId?: string; startedAt?: string; endedAt?: string; isOvertime?: boolean | null; isNight?: boolean | null; isHolidayWork?: boolean | null };
      const start = timestamp(basis.startedAt);
      return {
        start, name: people.get(c.employeeId)!.name,
        cells: [people.get(c.employeeId)!.name, basis.sourceSessionId ? sourceDates.get(c.id)?.get(basis.sourceSessionId) ?? null : null,
          start, timestamp(basis.endedAt), flag(basis.isOvertime), flag(basis.isNight), flag(basis.isHolidayWork), decimal(line.durationMinutes),
          decimal(line.hourlyRate), decimal(line.multiplier), decimal(line.grossAmount), decimal(line.includedMinutes), decimal(line.payableMinutes),
          decimal(line.additionalAmount), c.calculationVersion, c.id],
      };
    }).sort((a, b) => a.name.localeCompare(b.name, "ko") || (a.start ?? "").localeCompare(b.start ?? ""));
    return {
      summaries,
      lines: lineRows.map(row => row.cells),
      adjustments: format === "detail" ? adjustments.map(a => {
        const c = calculationById.get(a.payrollCalculationId)!;
        return [people.get(c.employeeId)!.name, a.kind === "REVERSAL" ? "정정 취소" : a.kind === "DIFFERENCE" ? "별도 정정" : "기존 조정",
          decimal(a.amount), a.reason, people.get(a.createdBy)?.name ?? "처리자 이름 미확인", timestamp(a.createdAt), c.calculationVersion, c.id];
      }) : [],
      conditions: [
        `직원: ${people.get(query.employeeId ?? "")?.name ?? "전체"}`,
        `부서(현재 소속): ${department?.name ?? (filters.department === "unassigned" ? "미배정" : "전체")}`,
        `상태: ${filters.status ? displayValue(filters.status) : "전체"}`,
        `검색: ${filters.search || "없음"}`,
      ].join("   |   "),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  const requestId = randomUUID();
  const metadata = {
    schemaVersion: 1, requestId, month, format, employeeId: query.employeeId, department: filters.department, status: filters.status,
    searchSha256: filters.search ? createHash("sha256").update(filters.search).digest("hex") : null,
    count: report.summaries.length, detailCount: report.lines.length, adjustmentCount: report.adjustments.length,
    calculations: report.summaries.map(({ calculationId, version }) => ({ calculationId, version })),
  };
  const audit = (action: string, details?: object) => db.insert(auditLogs).values({
    id: randomUUID(), actorId: actor.employeeId, action, targetType: "SETTLEMENT_REPORT", targetId: month,
    metadata: { ...metadata, ...details },
  });
  await audit("report.export.requested");
  try {
    const buffer = await createSettlementWorkbook({ ...report, month, generatedAt, format });
    if (buffer.byteLength > maxFileBytes) throw new SettlementError(413, "Excel 파일이 큽니다. 직원 또는 부서 조건을 좁혀 주세요.");
    await audit("report.export.generated", { bytes: buffer.byteLength, sha256: createHash("sha256").update(Buffer.from(buffer)).digest("hex") });
    return buffer;
  } catch (error) {
    try {
      await audit("report.export.failed", { code: error instanceof SettlementError ? "SIZE_LIMIT" : "EXPORT_FAILED" });
    } catch {
      console.error("Settlement export audit unavailable", { requestId });
    }
    throw error;
  }
}
