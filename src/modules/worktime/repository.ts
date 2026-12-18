import { replayCorrections, type CorrectionChange } from "@/modules/attendance/correction-domain";
import { correctionRequests } from "@/db/schema";
import { parseSettings } from "@/modules/policy/settings";
import "server-only";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { attendanceEvents, attendanceCorrections, employeePolicyAssignments, workPolicies, holidayCalendars, holidays, workSchedules, leaveRecords, workSessions } from "@/db/schema";
import { calculate, dayAfter, midnight, type DayContext } from "./engine";
import { effectivePartialKind, leaveMinutesOf, partialLeaveKind, partialLeaveRules } from "@/modules/policy/leave";
import { COMMON_CALENDAR_ID, commonDay, isStatutoryHoliday } from "@/modules/calendar/common";
export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Source = Pick<typeof workSessions.$inferSelect, "id" | "employeeId" | "workDate" | "clockOutAt">;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** 주 시작 요일로 거슬러 올라간 주의 첫 날. */
function weekStartOf(day: string, weekStartsOn: number) {
  let d = day;
  for (let back = (weekday(day) - weekStartsOn + 7) % 7; back > 0; back--) d = new Date(midnight(d).getTime() - 3_600_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  return d;
}
// 종료된 근무의 소정 근로 분은 같은 트랜잭션 안에서 변하지 않으므로 재사용한다.
const regularCache = new WeakMap<object, Map<string, number>>();
/** 같은 주 앞선 근무일의 휴일이 아닌 소정(연장 아닌) 근로 분 합계. 판정 기준을 만들 수 없으면 null. */
async function weekPriorRegularMinutes(tx: Tx, source: Source, settings: { weekStartsOn: number | null } | undefined): Promise<number | null | undefined> {
  if (!settings) return undefined;
  if (settings.weekStartsOn === null) return null;
  const start = weekStartOf(source.workDate, settings.weekStartsOn);
  if (start >= source.workDate) return 0;
  const priors = await tx.select().from(workSessions).where(and(eq(workSessions.employeeId, source.employeeId), eq(workSessions.calculationVersion, 1), gte(workSessions.workDate, start), lt(workSessions.workDate, source.workDate))).orderBy(asc(workSessions.workDate), asc(workSessions.clockInAt));
  const cache = regularCache.get(tx) ?? regularCache.set(tx, new Map()).get(tx)!;
  let accumulated = 0;
  for (const prior of priors) {
    const key = `${prior.id}:${accumulated}`;
    let minutes = prior.clockOutAt ? cache.get(key) : undefined;
    if (minutes === undefined) {
      try {
        const end = prior.clockOutAt ?? new Date();
        const input = await loadInput(tx, prior, end, undefined, accumulated);
        minutes = calculate(input).segments.filter(x => x.isOvertime === false && x.isHolidayWork === false).reduce((sum, x) => sum + x.durationMinutes, 0);
      } catch { return null; }
      if (prior.clockOutAt) cache.set(key, minutes);
    }
    accumulated += minutes;
  }
  return accumulated;
}
export async function loadInput(tx: Tx, source: Source, asOf: Date, proposed?: { id: string; changes: CorrectionChange[] }, priorRegularMinutes?: number) {
  const originalEvents = await tx.select().from(attendanceEvents).where(and(eq(attendanceEvents.employeeId, source.employeeId), eq(attendanceEvents.workSessionId, source.id), eq(attendanceEvents.verificationStatus, "ACCEPTED"))).orderBy(asc(attendanceEvents.occurredAt), asc(attendanceEvents.recordedAt));
  const assignments = await tx.select({ assignment: employeePolicyAssignments, policy: workPolicies }).from(employeePolicyAssignments).innerJoin(workPolicies, eq(employeePolicyAssignments.workPolicyId, workPolicies.id)).where(eq(employeePolicyAssignments.employeeId, source.employeeId)).orderBy(asc(employeePolicyAssignments.id));
  const commonCalendars = await tx.select().from(holidayCalendars).where(eq(holidayCalendars.id, COMMON_CALENDAR_ID));
  const calendars = commonCalendars.map(calendar => ({ calendar }));
  const calendarHolidays = await tx.select().from(holidays).where(eq(holidays.calendarId, COMMON_CALENDAR_ID)).orderBy(asc(holidays.id));
  const schedules = await tx.select().from(workSchedules).where(eq(workSchedules.employeeId, source.employeeId)).orderBy(asc(workSchedules.id));
  const leaves = await tx.select().from(leaveRecords).where(and(eq(leaveRecords.employeeId, source.employeeId), eq(leaveRecords.approvedStatus, "APPROVED"))).orderBy(asc(leaveRecords.id));
  const corrections = await tx.select().from(attendanceCorrections).where(and(eq(attendanceCorrections.employeeId, source.employeeId), eq(attendanceCorrections.status, "APPROVED"))).orderBy(asc(attendanceCorrections.id));
  const approvedRequests = await tx.select().from(correctionRequests).where(and(eq(correctionRequests.sessionId, source.id), eq(correctionRequests.status, "APPROVED"))).orderBy(asc(correctionRequests.decidedAt), asc(correctionRequests.id));
  const events = replayCorrections(originalEvents, proposed ? [...approvedRequests, proposed] : approvedRequests);
  const active = (entry: { effectiveFrom: string; effectiveTo: string | null }, day: string) => entry.effectiveFrom <= day && (!entry.effectiveTo || entry.effectiveTo > day);
  const days: DayContext[] = [];
  const end = events.at(-1)?.eventType === "CLOCK_OUT" ? events.at(-1)!.occurredAt : (source.clockOutAt ?? asOf);
  for (let day = source.workDate; midnight(day) <= end; day = dayAfter(day)) {
    const policy = assignments.filter(p => active(p.assignment, day) && active(p.policy, day));
    const settings = policy.length === 1 ? parseSettings(policy[0].policy.settings) : undefined;
    const dayType = commonDay(day, calendarHolidays, settings?.restWeekdays);
    const holiday = isStatutoryHoliday(day, calendarHolidays, settings?.weeklyHolidayWeekdays);
    const dayLeaves = leaves.filter(l => l.startAt < midnight(dayAfter(day)) && l.endAt > midnight(day));
    const leave = dayLeaves.length > 0;
    const partialKind = partialLeaveKind(dayLeaves);
    const leaveMinutes = partialKind && dayLeaves.length === 1 ? leaveMinutesOf(dayLeaves[0]) : undefined;
    const rules = partialKind && policy.length === 1 && settings ? partialLeaveRules(partialKind, policy[0].policy, settings, leaveMinutes) : undefined;
    const leaveKind = partialKind && policy.length === 1 ? effectivePartialKind(partialKind, policy[0].policy, leaveMinutes) : partialKind;
    days.push({ settings, leaveKind: leaveKind ?? undefined, halfDayPolicyEligible: Boolean(partialKind) || !leave, date: day, policyId: policy.length === 1 ? policy[0].policy.id : null, policyVersion: policy.length === 1 ? policy[0].policy.version : null, requiredMinutes: (dayType !== "WORKDAY" ? 0 : null) ?? (policy.length === 1 ? (leave ? (rules?.requiredMinutes ?? null) : policy[0].policy.dailyWorkMinutes) : null), requiredBreakMinutes: policy.length === 1 ? (leave ? (rules?.requiredBreakMinutes ?? null) : policy[0].policy.breakMinutes) : null, overtimeThresholdMinutes: policy.length === 1 ? (rules?.overtimeThresholdMinutes ?? policy[0].policy.dailyWorkMinutes) : null, holiday, halfDay: leave });
  }
  // 주 40시간 초과 연장 판정 입력. 앞선 기록을 이미 계산해 넘긴 경우(재귀)에는 다시 조회하지 않는다.
  const weekPrior = priorRegularMinutes ?? await weekPriorRegularMinutes(tx, source, days[0]?.settings);
  return { events, asOf: end, days, weekPriorRegularMinutes: weekPrior, evidence: { assignments, calendars, calendarHolidays, schedules, leaves, approvedRequests, originalEvents, corrections: corrections.filter(c => events.some(e => e.id === c.eventId)) } };
}
