import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { calculate, midnight } from "@/modules/worktime/engine";
import { loadInput } from "@/modules/worktime/repository";
import { workDate } from "@/modules/attendance/domain";
import { parseSettings, defaultSettings } from "@/modules/policy/settings";
import { calculatePayroll, PAYROLL_ENGINE_VERSION, type WageSegment } from "./engine";
import { isPayrollEmployee } from "./eligibility";
import { CompensationError } from "./domain";
import { computeProration } from "./proration";
import { weekStartsFor } from "./weekly";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
type Db = ReturnType<typeof import("@/db").getDb>;
export function monthRange(month: unknown) {
  if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new CompensationError(400, "정산월은 YYYY-MM 형식이어야 합니다.");
  const [year, n] = month.split("-").map(Number);
  return { from: `${month}-01`, to: `${n === 12 ? year + 1 : year}-${String(n === 12 ? 1 : n + 1).padStart(2, "0")}-01` };
}
export async function lockPayrollInputs(tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) {
  // Prevent input changes between snapshot validation and append/commit, including new source rows.
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
  await tx.execute(sql`LOCK TABLE work_policies, employee_policy_assignments,
    payroll.compensation_contracts, work_sessions, attendance_events, attendance_corrections,
    correction_requests, holiday_calendars, holidays, work_schedules, leave_records IN SHARE MODE`);
}
export async function evaluatePayroll(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], employeeId: string, month: unknown) {
  const { from, to } = monthRange(month);
  // WORK_DATE attribution can include work after month end; load those contracts too.
  const contracts = await tx.select().from(s.compensationContracts).where(eq(s.compensationContracts.employeeId, employeeId)).orderBy(asc(s.compensationContracts.effectiveFrom));
  const monthContracts = contracts.filter(c => c.effectiveFrom < to && (!c.effectiveTo || c.effectiveTo > from));
  const assignments = await tx.select({ assignment: s.employeePolicyAssignments, policy: s.workPolicies }).from(s.employeePolicyAssignments).innerJoin(s.workPolicies, eq(s.workPolicies.id, s.employeePolicyAssignments.workPolicyId)).where(and(eq(s.employeePolicyAssignments.employeeId, employeeId), sql`${s.employeePolicyAssignments.effectiveFrom} < ${to}::date AND (${s.employeePolicyAssignments.effectiveTo} IS NULL OR ${s.employeePolicyAssignments.effectiveTo} > ${from}::date)`)).orderBy(asc(s.employeePolicyAssignments.effectiveFrom));
  const settings = assignments.length ? parseSettings(assignments[0].policy.settings) : { ...defaultSettings };
  const reasons = new Set<string>();
  if (!assignments.length) reasons.add("POLICY_MISSING");
  if (assignments.some(a => JSON.stringify(parseSettings(a.policy.settings)) !== JSON.stringify(settings))) reasons.add("MONTH_POLICY_CHANGE_REVIEW_REQUIRED");
  // 월 일부만 유효한 단일 계약(입사·퇴사 월)은 기본급 일할로 계산하고, 월중 계약 변경은 검토로 보류한다.
  const contract = monthContracts.length === 1 ? monthContracts[0] : null;
  if (!contract) reasons.add(monthContracts.length ? "MONTH_CONTRACT_CHANGE_REVIEW_REQUIRED" : "CONTRACT_MISSING");
  const sources = await tx.select().from(s.workSessions).where(and(eq(s.workSessions.employeeId, employeeId), eq(s.workSessions.calculationVersion, 1), settings.monthAttribution === "WORK_DATE" ? sql`${s.workSessions.workDate} >= ${from}::date AND ${s.workSessions.workDate} < ${to}::date` : sql`(select latest.clock_in_at from work_sessions latest where latest.employee_id = ${s.workSessions.employeeId} and latest.work_date = ${s.workSessions.workDate} order by latest.calculation_version desc limit 1) < ${midnight(to)} AND coalesce((select latest.clock_out_at from work_sessions latest where latest.employee_id = ${s.workSessions.employeeId} and latest.work_date = ${s.workSessions.workDate} order by latest.calculation_version desc limit 1), now()) > ${midnight(from)}`)).orderBy(asc(s.workSessions.clockInAt));
  const segments: WageSegment[] = [];
  const sourceSnapshots = [];
  const warnings: NonNullable<import("./engine").WageInput["warnings"]> = [];
  for (const source of sources) {
    const input = await loadInput(tx, source, source.clockOutAt ?? new Date());
    if ((!source.clockOutAt && !input.evidence.approvedRequests.length) || input.events.at(-1)?.eventType !== "CLOCK_OUT") throw new CompensationError(409, "정산 범위에 미종료 근무가 있습니다. 퇴근 기록을 먼저 확인하세요.");
    const calculation = calculate(input);
    sourceSnapshots.push({ source, input, calculation });
    if (input.evidence.corrections.length) reasons.add("CORRECTION_REPLAY_PENDING");
    // Attendance compliance warnings remain visible without suppressing wages for recorded work.
    if (calculation.unresolvedReasons.includes("BREAK_REQUIREMENT_UNMET") && calculation.requiredBreakMinutes !== null) warnings.push({ code: "BREAK_REQUIREMENT_UNMET", workDate: source.workDate, actualMinutes: calculation.breakMinutes, requiredMinutes: calculation.requiredBreakMinutes });
    if (calculation.requiredWorkMinutes !== null && calculation.actualWorkMinutes < calculation.requiredWorkMinutes) warnings.push({ code: "WORK_REQUIREMENT_UNMET", workDate: source.workDate, actualMinutes: calculation.actualWorkMinutes, requiredMinutes: calculation.requiredWorkMinutes });
    calculation.unresolvedReasons.filter(r => r !== "BREAK_REQUIREMENT_UNMET").forEach(r => reasons.add(r));
    for (const segment of calculation.segments) {
      const start = settings.monthAttribution === "WORK_DATE" ? segment.startedAt : new Date(Math.max(segment.startedAt.getTime(), midnight(from).getTime()));
      const end = settings.monthAttribution === "WORK_DATE" ? segment.endedAt : new Date(Math.min(segment.endedAt.getTime(), midnight(to).getTime()));
      if (start >= end) continue;
      const day = workDate(start);
      const matches = contracts.filter(r => r.effectiveFrom <= day && (!r.effectiveTo || r.effectiveTo > day));
      const policy = input.evidence.assignments.filter(p => p.assignment.effectiveFrom <= day && (!p.assignment.effectiveTo || p.assignment.effectiveTo > day) && p.policy.effectiveFrom <= day && (!p.policy.effectiveTo || p.policy.effectiveTo > day));
      segments.push({ ...segment, startedAt: start, endedAt: end, sourceSessionId: source.id, contractId: matches.length === 1 ? matches[0].id : null, policyId: policy.length === 1 ? policy[0].policy.id : null, regularMultiplier: policy[0]?.policy.regularMultiplier ?? "1", overtimeMultiplier: policy[0]?.policy.overtimeMultiplier ?? "1.5", nightOvertimeMultiplier: policy[0]?.policy.nightOvertimeMultiplier ?? "2" });
    }
  }
  if (!sources.length) reasons.add("NO_WORK_RECORDS");
  let proration: ReturnType<typeof computeProration> | null = null;
  if (contract) {
    const [person] = await tx.select({ hiredAt: s.employees.hiredAt, terminatedAt: s.employees.terminatedAt }).from(s.employees).where(eq(s.employees.id, employeeId));
    const holidays = await tx.select({ holidayDate: s.holidays.holidayDate }).from(s.holidays).where(eq(s.holidays.calendarId, COMMON_CALENDAR_ID));
    // 주 의무 근로시간 정책: 주 시작일이 정해져야 판정한다. 정해지지 않으면 종전 결근 규칙을 유지하고 미확정으로 표시한다.
    const weeklyOn = settings.weeklyRequiredMinutes !== null && settings.weekStartsOn !== null;
    if (settings.weeklyRequiredMinutes !== null && settings.weekStartsOn === null) reasons.add("WEEK_START_UNDECIDED");
    // 월 경계에 걸친 주는 주 전체를 판정하므로 앞쪽 기록·휴가도 읽는다.
    const weekStarts = weeklyOn ? weekStartsFor(from, to, settings.weekStartsOn!) : [];
    const windowFrom = weekStarts[0] && weekStarts[0] < from ? weekStarts[0] : from;
    const leaves = await tx.select({ leaveType: s.leaveRecords.leaveType, startAt: s.leaveRecords.startAt, endAt: s.leaveRecords.endAt }).from(s.leaveRecords).where(and(eq(s.leaveRecords.employeeId, employeeId), eq(s.leaveRecords.approvedStatus, "APPROVED"), sql`${s.leaveRecords.startAt} < ${midnight(to)} and ${s.leaveRecords.endAt} > ${midnight(windowFrom)}`));
    let weekly: NonNullable<Parameters<typeof computeProration>[0]["weekly"]> | undefined;
    if (weeklyOn) {
      const policy = assignments[0].policy;
      const workedMinutes = new Map<string, number>(), incompleteDates = new Set<string>();
      const add = (day: string, minutes: number) => workedMinutes.set(day, (workedMinutes.get(day) ?? 0) + minutes);
      const counted = new Set(sourceSnapshots.map(x => x.source.id));
      for (const x of sourceSnapshots) add(x.source.workDate, x.calculation.actualWorkMinutes);
      if (windowFrom < from) {
        // 월 밖에 있는 주 앞부분의 근로 기록. 종료되지 않은 기록이 있으면 그 주는 미확정으로 둔다.
        const extra = await tx.select().from(s.workSessions).where(and(eq(s.workSessions.employeeId, employeeId), eq(s.workSessions.calculationVersion, 1), sql`${s.workSessions.workDate} >= ${windowFrom}::date AND ${s.workSessions.workDate} < ${from}::date`));
        for (const source of extra) {
          if (counted.has(source.id)) continue;
          const input = await loadInput(tx, source, source.clockOutAt ?? new Date());
          if (input.events.at(-1)?.eventType !== "CLOCK_OUT") { incompleteDates.add(source.workDate); continue; }
          add(source.workDate, calculate(input).actualWorkMinutes);
        }
      }
      weekly = {
        weekStartsOn: settings.weekStartsOn!, requiredMinutes: settings.weeklyRequiredMinutes!, dailyMinutes: policy.dailyWorkMinutes,
        contracts, workedMinutes, incompleteDates,
        leaveCredit: { ANNUAL: policy.dailyWorkMinutes, HALF_DAY: policy.dailyWorkMinutes - policy.halfDayWorkMinutes, QUARTER_DAY: policy.dailyWorkMinutes - policy.quarterDayWorkMinutes },
      };
    }
    proration = computeProration({ from, to, contract, hiredAt: person?.hiredAt ?? null, terminatedAt: person?.terminatedAt ?? null, restWeekdays: settings.restWeekdays, holidays, workDates: new Set(sources.map(x => x.workDate)), leaves, today: workDate(new Date()), weekly });
    if (proration.coveredDays === 0) reasons.add("CONTRACT_MISSING");
  }
  // 새 지문(기본급·일할 근거)으로 구 엔진 계산이 재사용되지 않게 한다.
  const basis = { engineVersion: PAYROLL_ENGINE_VERSION, settlementWarningPolicyVersion: 1, employeeId, from, to, settings, contracts, assignments, sources: sourceSnapshots, proration };
  const fingerprint = createHash("sha256").update(JSON.stringify(basis)).digest("hex");
  const result = calculatePayroll({ segments, settings, includedMinutes: contract?.includedOvertimeMinutes ?? 960, baseSalary: contract?.baseSalary ?? null, overtimeRate: contract?.overtimeHourlyRate ?? null, standardHours: contract?.monthlyStandardHours ?? null, proration, unresolvedReasons: [...reasons], warnings });
  return { basis, fingerprint, result, contract };
}
export async function runPayroll(db: Db, actor: Principal, employeeId: string, month: unknown) {
  authorize(actor, "ADMIN");
  return db.transaction(tx => calculateEmployee(tx, actor, employeeId, month));
}
export async function calculateEmployee(tx: import("@/modules/worktime/repository").Tx, actor: Principal, employeeId: string, month: unknown) {
    const { from, to } = monthRange(month);
    // All employees in one month share a period. Serialize creation before taking employee locks.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'payroll:' + from}))`);
    await lockPayrollInputs(tx);
    const [employee] = await tx.select({ id: s.employees.id }).from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
    if (!employee) throw new CompensationError(404, "직원을 찾을 수 없습니다.");
    const { rows: [eligibility] } = await tx.execute<{ eligible: boolean }>(sql`select ${isPayrollEmployee(employeeId)} as eligible`);
    if (!eligibility.eligible) throw new CompensationError(400, "시스템 관리자는 임금 계산 대상에서 제외됩니다.");
    let [period] = await tx.select().from(s.payrollPeriods).where(and(eq(s.payrollPeriods.periodStart, from), eq(s.payrollPeriods.periodEnd, to))).for("update");
    if (!period) [period] = await tx.insert(s.payrollPeriods).values({ id: randomUUID(), periodStart: from, periodEnd: to }).returning();
    if (period.status === "FINALIZED") throw new CompensationError(409, "확정 정산은 재계산할 수 없습니다.");
    const { basis, fingerprint, result, contract } = await evaluatePayroll(tx, employeeId, month);
    const [previous] = await tx.select().from(s.payrollCalculations).where(and(eq(s.payrollCalculations.employeeId, employeeId), eq(s.payrollCalculations.payrollPeriodId, period.id))).orderBy(desc(s.payrollCalculations.calculationVersion)).limit(1);
    const previousSnapshot = previous?.inputSnapshot as { fingerprint?: string; result?: ReturnType<typeof calculatePayroll> } | undefined;
    if (previousSnapshot?.fingerprint === fingerprint) return { calculation: previous, result: previousSnapshot.result, replayed: true };
    const id = randomUUID();
    const [saved] = await tx.insert(s.payrollCalculations).values({ id, payrollPeriodId: period.id, employeeId, contractId: contract?.id ?? null, regularMinutes: result.regularMinutes, overtimeMinutes: result.overtimeMinutes, nightOvertimeMinutes: result.nightOvertimeMinutes, includedOvertimeMinutes: result.includedOvertimeMinutes, payableOvertimeMinutes: result.payableOvertimeMinutes, regularPay: result.regularPay, fixedAllowancePay: result.fixedAllowance, additionalOvertimePay: result.additionalOvertimePay, totalCalculatedPay: result.totalCalculatedPay, calculationVersion: (previous?.calculationVersion ?? 0) + 1, status: result.status, unresolvedReasons: result.unresolvedReasons, inputSnapshot: { ...basis, fingerprint, result } }).returning();
    if (result.lines.length) await tx.insert(s.payrollLineItems).values(result.lines.map(line => ({ id: randomUUID(), payrollCalculationId: id, workSegmentId: null, durationMinutes: line.durationMinutes, hourlyRate: line.hourlyRate, multiplier: line.multiplier, grossAmount: line.grossAmount, includedMinutes: line.includedMinutes, payableMinutes: line.payableMinutes, additionalAmount: line.additionalAmount, basisSnapshot: line })));
    await tx.insert(s.auditLogs).values({ id: randomUUID(), actorId: actor.employeeId, action: "payroll.calculate", targetType: "PAYROLL_CALCULATION", targetId: id, metadata: { fingerprint, previousId: previous?.id ?? null, status: result.status } });
    return { calculation: saved, result, replayed: false };
}
export async function readPayroll(db: Db, actor: Principal, employeeId: string, month: unknown) {
  authorize(actor, "ADMIN");
  const { from, to } = monthRange(month);
  return db.transaction(async tx => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    const [calculation] = await tx.select({ calculation: s.payrollCalculations }).from(s.payrollCalculations).innerJoin(s.payrollPeriods, eq(s.payrollPeriods.id, s.payrollCalculations.payrollPeriodId)).where(and(eq(s.payrollCalculations.employeeId, employeeId), eq(s.payrollPeriods.periodStart, from), eq(s.payrollPeriods.periodEnd, to))).orderBy(desc(s.payrollCalculations.calculationVersion)).limit(1);
    if (!calculation) return { calculation: null, lines: [] };
    const lines = await tx.select().from(s.payrollLineItems).where(eq(s.payrollLineItems.payrollCalculationId, calculation.calculation.id)).orderBy(asc(s.payrollLineItems.id));
    return { ...calculation, lines };
  });
}
