import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { CompensationError, decimal, planPeriod, required, validDate } from "./domain";
type Db = ReturnType<typeof import("@/db").getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
async function snapshot(tx: Tx, employeeId: string) {
  const [person] = await tx.select({ id: s.employees.id }).from(s.employees).where(eq(s.employees.id, employeeId));
  if (!person) throw new CompensationError(404, "직원을 찾을 수 없습니다.");
  const rates = await tx.select().from(s.hourlyRateHistories).where(eq(s.hourlyRateHistories.employeeId, employeeId)).orderBy(asc(s.hourlyRateHistories.effectiveFrom));
  const contracts = await tx.select().from(s.compensationContracts).where(eq(s.compensationContracts.employeeId, employeeId)).orderBy(asc(s.compensationContracts.effectiveFrom));
  const periods = await tx.select({ id: s.payrollCalculations.id, status: s.payrollCalculations.status, from: s.payrollPeriods.periodStart, to: s.payrollPeriods.periodEnd }).from(s.payrollCalculations).innerJoin(s.payrollPeriods, eq(s.payrollPeriods.id, s.payrollCalculations.payrollPeriodId)).where(eq(s.payrollCalculations.employeeId, employeeId));
  const audit = await tx.select({ id: s.auditLogs.id }).from(s.auditLogs).where(and(eq(s.auditLogs.targetType, "COMPENSATION"), eq(s.auditLogs.targetId, employeeId))).orderBy(asc(s.auditLogs.id));
  return { rates, contracts, periods, revision: createHash("sha256").update(JSON.stringify({ rates, contracts, audit })).digest("hex") };
}
export async function getCompensation(db: Db, actor: Principal, employeeId: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => {
    // Serialize readers with writers so rates, contracts and revision describe one state.
    await tx.select().from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
    return snapshot(tx, employeeId);
  });
}
export type CompensationData = Awaited<ReturnType<typeof getCompensation>>;
export async function changeCompensation(db: Db, actor: Principal, employeeId: string, kind: "hourly-rates" | "contracts", previousId: string | undefined, input: unknown) {
  authorize(actor, "ADMIN");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CompensationError(400, "잘못된 요청입니다.");
  const b = input as Record<string, unknown>;
  const from = validDate(b.effectiveFrom), to = b.effectiveTo == null || b.effectiveTo === "" ? null : validDate(b.effectiveTo);
  const reason = required(b.reason, "변경 사유");
  const revision = required(b.revision, "조회 버전");
  const hourlyRate = kind === "hourly-rates" ? decimal(b.hourlyRate, true) : undefined;
  const fixedOvertimeAllowance = kind === "contracts" && b.fixedOvertimeAllowance != null && b.fixedOvertimeAllowance !== "" ? decimal(b.fixedOvertimeAllowance, false) : null;
  if (kind === "contracts" && ((b.includedOvertimeMinutes !== undefined && b.includedOvertimeMinutes !== 960) || (b.allocationPolicy !== undefined && b.allocationPolicy !== "UNDECIDED") || (b.allowanceComparisonPolicy !== undefined && b.allowanceComparisonPolicy !== "UNDECIDED"))) throw new CompensationError(400, "확정된 포함시간과 미정 정책은 변경할 수 없습니다.");
  return db.transaction(async tx => {
    await tx.select().from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
    const data = await snapshot(tx, employeeId);
    if (revision !== data.revision) throw new CompensationError(409, "다른 변경이 저장되었습니다. 다시 조회하세요.");
    const rows = kind === "hourly-rates" ? data.rates : data.contracts;
    const previous = planPeriod(rows, previousId, from, to);
    const id = randomUUID();
    const table = kind === "hourly-rates" ? s.hourlyRateHistories : s.compensationContracts;
    if (previous) await tx.update(table).set({ effectiveTo: from }).where(and(eq(table.id, previous.id), eq(table.employeeId, employeeId)));
    const base = { id, employeeId, effectiveFrom: from, effectiveTo: to };
    const values = kind === "hourly-rates" ? { ...base, hourlyRate: hourlyRate! } : { ...base, includedOvertimeMinutes: 960, fixedOvertimeAllowance, allocationPolicy: "UNDECIDED", allowanceComparisonPolicy: "UNDECIDED" };
    if (kind === "hourly-rates") await tx.insert(s.hourlyRateHistories).values({ ...base, hourlyRate: hourlyRate! });
    else await tx.insert(s.compensationContracts).values({ ...base, includedOvertimeMinutes: 960, fixedOvertimeAllowance, allocationPolicy: "UNDECIDED", allowanceComparisonPolicy: "UNDECIDED" });
    const affected = data.periods.filter(p => p.to > from && (!to || p.from < to));
    await tx.insert(s.auditLogs).values({ id: randomUUID(), actorId: actor.employeeId, action: `${kind}.${previous ? "change" : "create"}`, targetType: "COMPENSATION", targetId: employeeId, metadata: { reason, before: rows.find(r => r.id === previousId) ?? null, after: values, previousEffectiveTo: previous ? from : null, affected } });
    return { id, affected };
  });
}
