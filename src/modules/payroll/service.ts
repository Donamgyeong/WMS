import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { CompensationError, decimal, planPeriod, required, validDate } from "./domain";
import { scaleForSchedule } from "./schedule";
type Db = ReturnType<typeof import("@/db").getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
async function snapshot(tx: Tx, employeeId: string) {
  const [person] = await tx.select({ id: s.employees.id }).from(s.employees).where(eq(s.employees.id, employeeId));
  if (!person) throw new CompensationError(404, "직원을 찾을 수 없습니다.");
  const contracts = await tx.select().from(s.compensationContracts).where(eq(s.compensationContracts.employeeId, employeeId)).orderBy(asc(s.compensationContracts.effectiveFrom));
  const periods = await tx.select({ id: s.payrollCalculations.id, status: s.payrollCalculations.status, from: s.payrollPeriods.periodStart, to: s.payrollPeriods.periodEnd }).from(s.payrollCalculations).innerJoin(s.payrollPeriods, eq(s.payrollPeriods.id, s.payrollCalculations.payrollPeriodId)).where(eq(s.payrollCalculations.employeeId, employeeId));
  const audit = await tx.select({ id: s.auditLogs.id }).from(s.auditLogs).where(and(eq(s.auditLogs.targetType, "COMPENSATION"), eq(s.auditLogs.targetId, employeeId))).orderBy(asc(s.auditLogs.id));
  return { contracts, periods, revision: createHash("sha256").update(JSON.stringify({ contracts, audit })).digest("hex") };
}
export async function getCompensation(db: Db, actor: Principal, employeeId: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => {
    // Serialize readers with writers so contracts and revision describe one state.
    await tx.select().from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
    return snapshot(tx, employeeId);
  });
}
export type CompensationData = Awaited<ReturnType<typeof getCompensation>>;
export async function changeCompensation(db: Db, actor: Principal, employeeId: string, kind: "hourly-rates" | "contracts", previousId: string | undefined, input: unknown) {
  authorize(actor, "ADMIN");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CompensationError(400, "잘못된 요청입니다.");
  if (kind !== "contracts") throw new CompensationError(410, "별도 시급 등록은 종료되었습니다. 계약에 기본급·연장 시급을 포함해 등록하세요.");
  const b = input as Record<string, unknown>;
  const from = validDate(b.effectiveFrom), to = b.effectiveTo == null || b.effectiveTo === "" ? null : validDate(b.effectiveTo);
  const reason = required(b.reason, "변경 사유");
  const revision = required(b.revision, "조회 버전");
  const baseSalary = decimal(b.baseSalary, true);
  // 문서 §3: 연장 시급은 입력하지 않고 월 고정급여·월 기준시간·고정 연장시간으로 파생한다.
  if (b.overtimeHourlyRate != null && b.overtimeHourlyRate !== "") throw new CompensationError(400, "연장 시급은 입력하지 않습니다. 월 통상임금 산정 기준시간과 고정 연장시간으로 기본 시급을 산정합니다.");
  let standardHours: string;
  try { standardHours = decimal(b.standardHours, true); } catch { throw new CompensationError(400, "월 통상임금 산정 기준시간(시간)은 0보다 큰 십진수로 입력하세요."); }
  const fixedMinutes = b.includedOvertimeMinutes === undefined || b.includedOvertimeMinutes === "" ? 960 : Number(b.includedOvertimeMinutes);
  const weeklyMinutes = b.weeklyScheduledMinutes === undefined || b.weeklyScheduledMinutes === "" ? 2400 : Number(b.weeklyScheduledMinutes);
  // 입력은 주 5일(주 40시간) 기준이며, 파트타임은 주 소정근로시간 비율로 환산해 저장한다.
  const scaled = scaleForSchedule(standardHours, fixedMinutes, weeklyMinutes);
  if (b.hourlyRate != null && b.hourlyRate !== "" || b.fixedOvertimeAllowance != null && b.fixedOvertimeAllowance !== "") throw new CompensationError(400, "시급·고정수당은 직접 입력하지 않습니다. 월 고정급여와 고정 연장시간으로 산정합니다.");
  return db.transaction(async tx => {
    await tx.select().from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
    const data = await snapshot(tx, employeeId);
    if (revision !== data.revision) throw new CompensationError(409, "다른 변경이 저장되었습니다. 다시 조회하세요.");
    const rows = data.contracts;
    const previous = planPeriod(rows, previousId, from, to);
    const id = randomUUID();
    const table = s.compensationContracts;
    if (previous) await tx.update(table).set({ effectiveTo: from }).where(and(eq(table.id, previous.id), eq(table.employeeId, employeeId)));
    const base = { id, employeeId, effectiveFrom: from, effectiveTo: to };
    const values = { ...base, baseSalary, overtimeHourlyRate: null, hourlyRate: null, monthlyStandardHours: scaled.standardHours, weeklyScheduledMinutes: weeklyMinutes, includedOvertimeMinutes: scaled.fixedOvertimeMinutes, fixedOvertimeAllowance: null, allocationPolicy: "UNDECIDED", allowanceComparisonPolicy: "UNDECIDED" };
    await tx.insert(s.compensationContracts).values(values);
    const affected = data.periods.filter(p => p.to > from && (!to || p.from < to));
    await tx.insert(s.auditLogs).values({ id: randomUUID(), actorId: actor.employeeId, action: `${kind}.${previous ? "change" : "create"}`, targetType: "COMPENSATION", targetId: employeeId, metadata: { reason, before: rows.find(r => r.id === previousId) ?? null, after: values, previousEffectiveTo: previous ? from : null, affected } });
    return { id, affected };
  });
}
