import { isPayrollEmployee } from "@/modules/payroll/eligibility";
import { parseSettings } from "@/modules/policy/settings";
import { sumAmounts } from "@/modules/settlement/domain";
import { payrollWarning } from "@/modules/payroll/reasons";
import { roleLabel } from "@/modules/identity/role-labels";
import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { authorize, AccessError, type Principal } from "@/modules/identity/domain";
import { getWorktime } from "@/modules/worktime/service";
import { midnight, dayAfter } from "@/modules/worktime/engine";
import { duration, dateTime } from "@/modules/dashboard/domain";
import { adminRoutes, teamRoutes } from "./routes";
import { calculationStatus, settlementListTitle, summarizeRestWeekdays } from "./management-ui";
import { ManagementError } from "./management-domain";
import type { ManagementData, ManagementQuery, ManagementSection, ManagementRow } from "./management-types";
import { canCorrectDirectly, directCorrectionPolicy } from "@/modules/attendance/direct-correction-policy";
const value = (v: unknown) => v === null || v === undefined ? "미확정" : typeof v === "object" ? JSON.stringify(v) : String(v);
const at = (v: Date | null) => v ? dateTime(v) : "—";
const effective = (v: { effectiveFrom: string; effectiveTo: string | null }) => `${v.effectiveFrom}~${v.effectiveTo ?? "종료 없음"} (종료일 제외)`;
const numericMinutes = (v: string | null) => v === null ? null : Number(v);
const minutes = (v: string | number | null) => v === null ? "미확정" : duration(Number(v));
/** v3 계산의 기본급 일할 근거. 종전 계산에는 근거가 없어 "—"를 표시한다. */
function weeklyText(w: { shortfallMinutes: number; weeks: { weekStart: string; weekEnd: string; requiredMinutes: number; creditedMinutes: number; shortfallMinutes: number }[]; pendingWeekStarts: string[] } | undefined) {
  if (!w) return [];
  const short = w.weeks.filter(x => x.shortfallMinutes > 0).map(x => `${x.weekStart}~${x.weekEnd} 의무 ${duration(x.requiredMinutes)} 중 ${duration(x.creditedMinutes)} 인정, ${duration(x.shortfallMinutes)} 부족`);
  return [w.shortfallMinutes > 0 ? `주간 부족 ${duration(w.shortfallMinutes)} 공제 (${short.join("; ")})` : "주간 의무시간 충족", w.pendingWeekStarts.length ? `판정 전 주 ${w.pendingWeekStarts.join(", ")} (미확정)` : ""];
}
function prorationText(snapshot: unknown) {
  const p = (snapshot as { result?: { proration?: { monthDays: number; payableDays: number; coveredDays: number; absentDates: string[]; unpaidLeaveDates: string[]; weekly?: { dailyMinutes: number; shortfallMinutes: number; weeks: { weekStart: string; weekEnd: string; requiredMinutes: number; creditedMinutes: number; shortfallMinutes: number }[]; pendingWeekStarts: string[] } } | null } } | null)?.result?.proration;
  if (!p) return "—";
  const extra = [p.absentDates.length ? `결근 ${p.absentDates.join(", ")}` : "", p.unpaidLeaveDates.length ? `무급휴가·휴직 ${p.unpaidLeaveDates.join(", ")}` : "", ...weeklyText(p.weekly)].filter(Boolean).join(" · ");
  return `${p.payableDays}/${p.monthDays}일 (재직·계약 ${p.coveredDays}일)${extra ? ` · ${extra}` : ""}`;
}
const money = (v: string | null) => v === null ? "미확정" : `${v}원`;
const row = (id: string, cells: unknown[], extra: Partial<ManagementRow> = {}): ManagementRow => ({ id, cells: cells.map(value), ...extra });

export async function getManagement(principal: Principal, area: "team" | "admin", key: string, query: ManagementQuery, transaction?: import("@/modules/worktime/repository").Tx): Promise<ManagementData> {
  authorize(principal, area === "admin" ? "ADMIN" : "MANAGER");
  const routes = area === "admin" ? adminRoutes : teamRoutes;
  if (!routes.some(r => r.key === key) || key === area) throw new ManagementError(404, "화면을 찾을 수 없습니다.");
  const db = transaction ?? getDb();
  const scope = area === "team" ? (principal.departmentIds.length ? inArray(s.employees.departmentId, principal.departmentIds) : sql`false`) : undefined;
  const people = await db.select({ id: s.employees.id, name: sql<string>`coalesce(${s.employees.name}, ${s.user.name})`, departmentId: s.employees.departmentId, department: sql<string>`coalesce(${s.departments.name}, '부서 미배정')`, payrollEligible: isPayrollEmployee(s.employees.id), employeeNo: s.employees.employeeNo, active: s.employees.active, hiredAt: s.employees.hiredAt, terminatedAt: s.employees.terminatedAt }).from(s.employees).innerJoin(s.user, eq(s.user.id, s.employees.userId)).leftJoin(s.departments, eq(s.departments.id, s.employees.departmentId)).where(scope).orderBy(asc(s.user.name), asc(s.employees.id));
  // Strict team scope also applies to self and dual-role users.
  if (query.employeeId && !people.some(p => p.id === query.employeeId)) throw new AccessError(403);
  const departmentList = await db.select({ id: s.departments.id, name: s.departments.name }).from(s.departments).where(area === "team" ? (principal.departmentIds.length ? inArray(s.departments.id, principal.departmentIds) : sql`false`) : undefined).orderBy(asc(s.departments.name));
  const selected = query.employeeId ? people.filter(p => p.id === query.employeeId) : people;
  const ids = selected.map(p => p.id);
  const employeeScope = (column: AnyPgColumn) => ids.length ? inArray(column, ids) : sql`false`;
  const names = new Map(people.map(p => [p.id, `${p.name} · ${p.department}`]));
  const sections: ManagementSection[] = [];
  const add = (title: string, columns: string[], rows: ManagementRow[]) => sections.push({ title, columns, rows });
  const unavailable: string[] = [];
  let restWeekdays: ManagementData["restWeekdays"];
  let correctionTarget: ManagementData["correctionTarget"];

  if (["team-attendance", "team-detail", "admin-attendance"].includes(key)) {
    const records: ManagementRow[] = [], daily: ManagementRow[] = [], segments: ManagementRow[] = [];
    for (const person of selected) {
      const report = await getWorktime(principal, person.id, { from: query.from, to: query.to, basis: "WORK_DATE" });
      for (const session of report.sessions.filter(r => !query.workDate || r.workDate === query.workDate)) {
        const c = session.calculation;
        const extra = { employeeId: person.id, workDate: session.workDate, actualMinutes: c.actualWorkMinutes, provisional: c.provisional };
        records.push(row(session.id, [names.get(person.id), session.workDate, minutes(c.actualWorkMinutes), minutes(c.breakMinutes), c.state, calculationStatus(c), `v${session.calculationVersion}`, c.unresolvedReasons.join(", ") || "—"], extra));
        c.segments.forEach((segment, i) => segments.push(row(`${session.id}-${i}`, [names.get(person.id), session.workDate, at(segment.startedAt), at(segment.endedAt), minutes(segment.durationMinutes), value(segment.isOvertime), value(segment.isNight), value(segment.isHolidayWork), segment.unresolvedReasons.join(", ") || "—"], extra)));
      }
      const provisionalIds = new Set(report.sessions.filter(session => session.calculation.provisional).map(session => session.id));
      if (query.employeeId) report.daily.forEach(d => daily.push(row(`${person.id}-${d.key}`, [names.get(person.id), d.key, minutes(d.actualWorkMinutes), minutes(d.overtimeMinutes), minutes(d.nightMinutes), minutes(d.holidayMinutes)], { employeeId: person.id, workDate: d.key, provisional: d.sessionIds.some(id => provisionalIds.has(id)), dailyMinutes: [d.actualWorkMinutes, d.overtimeMinutes, d.nightMinutes, d.holidayMinutes] })));
    }
    add("근무일별 기록", ["직원·부서", "근무일", "실근로", "휴게", "상태", "계산 상태", "계산 버전", "미확정 사유"], records);
    if (key !== "team-detail" && query.employeeId) add("일별 집계", ["직원·부서", "근무일", "실근로", "연장", "야간", "휴일"], daily);
    if (query.employeeId && query.workDate) {
      const sessions = await db.select().from(s.workSessions).where(and(eq(s.workSessions.employeeId, query.employeeId), eq(s.workSessions.workDate, query.workDate))).orderBy(asc(s.workSessions.calculationVersion));
      const source = sessions.find(v => v.calculationVersion === 1);
      const employee = selected[0];
      if (employee && query.workDate <= new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" })) {
        const roles = await db.select().from(s.employeeRoles).where(eq(s.employeeRoles.employeeId, employee.id));
        if (canCorrectDirectly(principal, { ...employee, roles: roles.map(role => role.role) })) {
          correctionTarget = { hasSession: !!source };
        }
      }
      const events = await db.select({ id: s.attendanceEvents.id, eventType: s.attendanceEvents.eventType, occurredAt: s.attendanceEvents.occurredAt, recordedAt: s.attendanceEvents.recordedAt, source: s.attendanceEvents.source, verificationStatus: s.attendanceEvents.verificationStatus, workplace: s.workplaces.name }).from(s.attendanceEvents).leftJoin(s.workplaces, eq(s.workplaces.id, s.attendanceEvents.workplaceId)).where(and(eq(s.attendanceEvents.employeeId, query.employeeId), or(source ? eq(s.attendanceEvents.workSessionId, source.id) : sql`false`, and(isNull(s.attendanceEvents.workSessionId), sql`${s.attendanceEvents.occurredAt} >= ${midnight(query.workDate)} and ${s.attendanceEvents.occurredAt} < ${midnight(dayAfter(query.workDate))}`)))).orderBy(asc(s.attendanceEvents.occurredAt), asc(s.attendanceEvents.recordedAt));
      add("원본 이벤트", ["발생 시각", "기록 시각", "이벤트", "출처", "근무지", "검증"], events.map(e => row(e.id, [at(e.occurredAt), at(e.recordedAt), e.eventType, e.source, e.workplace ?? "—", e.verificationStatus])));
      const eventIds = events.map(e => e.id);
      const corrections = eventIds.length ? await db.select().from(s.attendanceCorrections).where(and(eq(s.attendanceCorrections.employeeId, query.employeeId), inArray(s.attendanceCorrections.eventId, eventIds))).orderBy(asc(s.attendanceCorrections.createdAt)) : [];
      add("정정 이력", ["원본 이벤트 ID", "요청 변경", "사유", "상태", "승인자", "기록 시각"], corrections.map(c => row(c.id, [c.eventId, c.requestedChange, c.reason, c.status, c.approvedBy ? names.get(c.approvedBy) ?? "처리자 이름 미확인" : "—", at(c.createdAt)])));
      const requests = source ? await db.select().from(s.correctionRequests).where(eq(s.correctionRequests.sessionId, source.id)).orderBy(asc(s.correctionRequests.createdAt)) : [];
      if (requests.length) {
        const processors = [...new Set(requests.flatMap(request => request.decidedBy ? [request.decidedBy] : []))];
        const handlers = processors.length ? await db.select({ id: s.employees.id, name: sql<string>`coalesce(${s.employees.name}, ${s.user.name})` }).from(s.employees).innerJoin(s.user, eq(s.employees.userId, s.user.id)).where(inArray(s.employees.id, processors)) : [];
        add("정정 신청·처리", ["처리 구분", "변경 내용", "사유", "상태", "처리자", "처리 사유", "처리 시각"], requests.map(r => row(r.id, [r.approvalPolicy === directCorrectionPolicy ? "직권 정정" : "직원 신청", r.changes, r.reason, r.status, handlers.find(handler => handler.id === r.decidedBy)?.name ?? "—", r.decisionReason ?? "—", at(r.decidedAt)])));
      }
      add("계산 버전 이력", ["버전", "출근", "퇴근", "실근로", "휴게", "상태", "정책 ID"], sessions.map(c => row(c.id, [c.calculationVersion, at(c.clockInAt), at(c.clockOutAt), minutes(c.actualWorkMinutes), minutes(c.breakMinutes), c.status, c.workPolicyId])));
      add("근로 구간", ["직원·부서", "근무일", "시작", "종료", "실근로", "연장", "야간", "휴일", "미확정 사유"], segments);
      const policies = sessions.length ? await db.select().from(s.workPolicies).where(inArray(s.workPolicies.id, [...new Set(sessions.map(c => c.workPolicyId))])) : [];
      add("적용 정책", ["정책", "버전", "유효 기간", "일 실근로", "휴게", "미정 정책"], policies.filter(p => !p.archivedAt).map(p => row(p.id, [p.name, p.version, effective(p), minutes(p.dailyWorkMinutes), minutes(p.breakMinutes), p.unresolvedPolicies])));
    }
    unavailable.push("연장근무 승인", "주 52시간 자동 경보·알림");
  } else if (key.endsWith("calendar")) {
    const leaves = await db.select().from(s.leaveRecords).where(and(employeeScope(s.leaveRecords.employeeId), sql`${s.leaveRecords.startAt} < ${midnight(query.to)} and ${s.leaveRecords.endAt} > ${midnight(query.from)}`)).orderBy(asc(s.leaveRecords.startAt));

    const holidayList = await db.select({ holiday: s.holidays, calendar: s.holidayCalendars.name, timezone: s.holidayCalendars.timezone }).from(s.holidays).innerJoin(s.holidayCalendars, eq(s.holidayCalendars.id, s.holidays.calendarId)).where(and(eq(s.holidays.calendarId, "common-holidays"), sql`${s.holidays.holidayDate} >= ${query.from}::date and ${s.holidays.holidayDate} < ${query.to}::date`)).orderBy(asc(s.holidays.holidayDate));
    add("휴가·반차", ["직원·부서", "유형", "시작", "종료", "승인 상태", "동기화 시각", "시간대"], leaves.map(v => row(v.id, [names.get(v.employeeId), v.leaveType, at(v.startAt), at(v.endAt), v.approvedStatus, at(v.syncedAt), v.leavePart ?? ""], { employeeId: v.employeeId, dates: { from: v.startAt.toISOString(), to: v.endAt.toISOString() } })));
    const applicableHolidays = holidayList;
    // 직원 배정과 무관하게 조회 기간에 유효한 정책(보관되지 않은 것)의 휴무 요일을 기준으로 한다.
    const assigned = await db.select({ settings: s.workPolicies.settings }).from(s.workPolicies).where(and(isNull(s.workPolicies.archivedAt), sql`${s.workPolicies.effectiveFrom} < ${query.to}::date`, or(isNull(s.workPolicies.effectiveTo), sql`${s.workPolicies.effectiveTo} > ${query.from}::date`)));
    restWeekdays = summarizeRestWeekdays([...new Map(assigned.map(a => { const days = parseSettings(a.settings).restWeekdays; return [days.join(","), days] as const; })).values()]);
    add("휴일 목록", ["날짜", "이름", "종류", "캘린더", "시간대", "유급 여부", "출처"], applicableHolidays.map(({ holiday: h, calendar, timezone }) => row(h.id, [h.holidayDate, h.name, h.holidayType, calendar, timezone, h.isPaid, h.source])));
    unavailable.push("다우오피스 휴가·반차 동기화");
  } else if (key === "admin-organization") {
    const [roles, managed, deptRows] = await Promise.all([db.select().from(s.employeeRoles), db.select().from(s.managedDepartments), db.select().from(s.departments)]);
    add("직원 목록", ["직원", "사번", "부서", "계정 상태", "입사일", "퇴사일", "역할", "담당 부서"], selected.map(p => row(p.id, [p.name, p.employeeNo ?? "—", p.department, p.active ? "활성" : "비활성", p.hiredAt ?? "—", p.terminatedAt ?? "—", roles.filter(r => r.employeeId === p.id).map(r => roleLabel(r.role)).join(", "), managed.filter(m => m.employeeId === p.id).map(m => departmentList.find(d => d.id === m.departmentId)?.name ?? m.departmentId).join(", ") || "—"], { employeeId: p.id })));
    add("부서 정보", ["부서", "상위 부서", "지정 부서장", "활성 직원"], deptRows.map(d => row(d.id, [d.name, departmentList.find(p => p.id === d.parentId)?.name ?? "—", names.get(d.managerId ?? "") ?? "미지정", people.filter(p => p.active && p.departmentId === d.id).length], { parentId: d.parentId })));
    unavailable.push("과거 소속 이력 관리·과거 부서 기준 조회", "직원·부서 영구 삭제");
  } else if (key === "admin-settings") {
    const [policies, places, networks, assignments] = await Promise.all([db.select().from(s.workPolicies).orderBy(asc(s.workPolicies.name), desc(s.workPolicies.version)), db.select().from(s.workplaces), db.select().from(s.workplaceIpRanges), db.select().from(s.employeePolicyAssignments).where(employeeScope(s.employeePolicyAssignments.employeeId)).orderBy(asc(s.employeePolicyAssignments.effectiveFrom))]);
    add("근무 정책", ["정책", "버전", "기간", "자율 출근", "의무 실근로", "휴게", "반차 실근로", "반차 휴게", "반반차 실근로", "반반차 휴게", "기본/연장/야간 연장 배율", "휴일 배율", "미정 정책", "등록 정책 설정"], policies.filter(p => !p.archivedAt).map(p => row(p.id, [p.name, p.version, effective(p), `${p.clockInFrom}~${p.clockInTo}`, minutes(p.dailyWorkMinutes), minutes(p.breakMinutes), minutes(p.halfDayWorkMinutes), minutes(p.halfDayBreakMinutes), minutes(p.quarterDayWorkMinutes), minutes(parseSettings(p.settings).quarterDayBreakMinutes), `${p.regularMultiplier}/${p.overtimeMultiplier}/${p.nightOvertimeMultiplier}`, p.holidayMultiplier, p.unresolvedPolicies, p.settings])));
    add("근무지·접속 검증", ["근무지", "GPS 위도", "GPS 경도", "등록 반경(m)", "허용 CIDR"], places.map(p => row(p.id, [p.name, p.latitude, p.longitude, p.gpsRadiusMeters, networks.filter(n => n.workplaceId === p.id).map(n => n.ipNetwork).join(", ") || "등록 없음"])));
    add("정책 적용 이력", ["직원·부서", "정책", "버전", "유효 기간"], assignments.map(a => {
      const policy = policies.find(p => p.id === a.workPolicyId);
      return row(a.id, [names.get(a.employeeId), policy?.name, policy?.version, effective(a)], { employeeId: a.employeeId });
    }));
    unavailable.push("근무지 삭제·사용 중지");
  } else if (key === "admin-contracts") {
    const contracts = await db.select().from(s.compensationContracts).where(employeeScope(s.compensationContracts.employeeId)).orderBy(desc(s.compensationContracts.effectiveFrom));
    add("기준일 계약 상태", ["직원·부서", "계약"], selected.map(p => {
      const current = contracts.find(c => c.employeeId === p.id && c.effectiveFrom <= query.from && (!c.effectiveTo || c.effectiveTo > query.from));
      return row(p.id, [names.get(p.id), !current ? "기준일 유효 계약 없음" : current.baseSalary === null || (current.overtimeHourlyRate === null && current.monthlyStandardHours === null) ? "월 고정급여·기준시간(또는 종전 연장 시급) 미확정" : "기준일 유효"], { employeeId: p.id });
    }));
    add("계약 이력", ["직원·부서", "월 고정급여", "연장 시급", "유효 기간", "고정 연장시간", "기준시간·주 소정근로", "종전 시급·고정수당 (참고)"], contracts.map(c => row(c.id, [names.get(c.employeeId), money(c.baseSalary), c.monthlyStandardHours !== null && c.baseSalary !== null ? `기본 시급×1.5 파생 (약 ${Math.round(Number(c.baseSalary) / (Number(c.monthlyStandardHours) + c.includedOvertimeMinutes / 60 * 1.5) * 1.5).toLocaleString("ko-KR")}원)` : money(c.overtimeHourlyRate), effective(c), minutes(c.includedOvertimeMinutes), c.monthlyStandardHours === null ? "미등록 (종전 계약)" : `${Number(c.monthlyStandardHours)}시간 · 주 ${c.weeklyScheduledMinutes ?? 2400}분`, c.hourlyRate === null && c.fixedOvertimeAllowance === null ? "—" : `${money(c.hourlyRate)} · ${money(c.fixedOvertimeAllowance ?? "0")}`], { employeeId: c.employeeId })));
    unavailable.push("월중 계약 변경 시 기본급·포함 연장시간 적용 (계산 미확정으로 보존)");
  } else if (key === "admin-settlements") {
    const periods = await db.select().from(s.payrollPeriods).where(sql`${s.payrollPeriods.periodStart} < ${query.to}::date and ${s.payrollPeriods.periodEnd} > ${query.from}::date`).orderBy(desc(s.payrollPeriods.periodStart));
    const periodIds = periods.map(p => p.id);
    const calculations = await db.select().from(s.payrollCalculations).where(and(employeeScope(s.payrollCalculations.employeeId), isPayrollEmployee(s.payrollCalculations.employeeId), periodIds.length ? inArray(s.payrollCalculations.payrollPeriodId, periodIds) : sql`false`)).orderBy(desc(s.payrollCalculations.calculationVersion));
    const latest = new Map<string, typeof calculations[number]>();
    const finalizations = periodIds.length ? await db.select().from(s.payrollFinalizations).where(inArray(s.payrollFinalizations.payrollPeriodId, periodIds)) : [];
    const finalTargets = new Map(finalizations.map(f => [f.payrollPeriodId, new Set(f.targets.map(t => t.calculationId))]));
    const finalizedPeriods = new Set(periods.filter(p => p.status === "FINALIZED").map(p => p.id));
    for (const c of calculations) {
      const targets = finalTargets.get(c.payrollPeriodId);
      if (finalizedPeriods.has(c.payrollPeriodId) && !(targets ? targets.has(c.id) : c.status === "FINALIZED")) continue;
      const key = `${c.payrollPeriodId}:${c.employeeId}`;
      if (!latest.has(key)) latest.set(key, c);
    }
    const calculationWarnings = (c: typeof calculations[number]) => ((c.inputSnapshot as { result?: { warnings?: { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }[] } }).result?.warnings ?? []).map(payrollWarning).join(" · ") || "—";
    const calculationRow = (c: typeof calculations[number]) => row(c.id, [names.get(c.employeeId), periods.find(p => p.id === c.payrollPeriodId)?.periodStart, c.status, c.calculationVersion, minutes(c.overtimeMinutes), minutes(c.includedOvertimeMinutes), minutes(c.payableOvertimeMinutes), money(c.additionalOvertimePay), money(c.totalCalculatedPay), c.unresolvedReasons, calculationWarnings(c)], { employeeId: c.employeeId, calculationId: c.id, allocation: { actual: numericMinutes(c.overtimeMinutes), included: numericMinutes(c.includedOvertimeMinutes), payable: numericMinutes(c.payableOvertimeMinutes) } });
    add("정산 기간", ["시작일", "종료일(제외)", "상태", "확정 시각"], periods.map(p => row(p.id, [p.periodStart, p.periodEnd, p.status, at(p.finalizedAt)])));
    const columns = ["직원·부서", "기간 시작", "상태", "버전", "실제 연장", "포괄 포함", "추가 대상", "추가 지급액", "세전 근로 산정액 (고정수당 포함)", "미확정 사유", "근무·휴게 경고"];
    add(settlementListTitle, columns, [...latest.values()].map(calculationRow));
    if (query.calculationId) {
      const c = calculations.find(v => v.id === query.calculationId);
      if (!c) throw new ManagementError(404, "조회 범위에 정산 기록이 없습니다.");
      const [lines, adjustments] = await Promise.all([db.select().from(s.payrollLineItems).where(eq(s.payrollLineItems.payrollCalculationId, c.id)), db.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.payrollCalculationId, c.id)).orderBy(asc(s.payrollAdjustments.createdAt))]);
      add("선택 정산", ["직원", "계산 ID", "일반 근로", "기본임금 (기본급 일할 적용)", "야간 연장", "계약 ID", "종전 고정수당", "기본급 일할 근거", "입력 스냅샷"], [row(c.id, [names.get(c.employeeId), c.id, minutes(c.regularMinutes), money(c.regularPay), minutes(c.nightOvertimeMinutes), c.contractId, money(c.fixedAllowancePay), prorationText(c.inputSnapshot), c.inputSnapshot])]);
      add("계산 근거", ["근로 구간 ID", "근로시간", "적용 단가 (연장 시급·종전 시급)", "배율 (종전 계산)", "구간 산출액 (포함분 포함)", "기본급 포함", "추가 지급 대상", "추가 지급액", "근거 스냅샷"], lines.map(l => row(l.id, [l.workSegmentId ?? "—", minutes(l.durationMinutes), money(l.hourlyRate), l.multiplier, money(l.grossAmount), minutes(l.includedMinutes), minutes(l.payableMinutes), money(l.additionalAmount), l.basisSnapshot])));
      add("정산 버전 이력", columns, calculations.filter(v => v.employeeId === c.employeeId && v.payrollPeriodId === c.payrollPeriodId).map(calculationRow));
      add("별도 조정 이력", ["종류", "금액", "사유", "작성자", "기록 시각", "근거 스냅샷"], adjustments.map(a => row(a.id, [a.kind === "REVERSAL" ? "정정 취소 기록" : a.kind === "DIFFERENCE" ? "별도 정정" : "기존 조정", money(a.amount), a.reason, names.get(a.createdBy) ?? a.createdBy, at(a.createdAt), a.basisSnapshot])));
      if (c.status === "FINALIZED") {
        const total = sumAmounts(adjustments.map(a => a.amount));
        add("정정 반영 합계", ["확정 원정산액", "누적 별도 정정액", "정정 반영 합계 (세전 산정액)"], [row(c.id, [money(c.totalCalculatedPay), money(total), money(c.totalCalculatedPay === null ? null : sumAmounts([c.totalCalculatedPay, total]))])]);
      }
    }
    unavailable.push("관리자 상세 접근 감사 기록 및 감사 로그 조회 UI");
  }
  return { asOf: new Date().toISOString(), from: query.from, to: query.to, employees: people.map(({ id, name, departmentId, department, payrollEligible }) => ({ id, name, departmentId, department, payrollEligible })), departments: departmentList, restWeekdays, correctionTarget, sections, unavailable };
}
