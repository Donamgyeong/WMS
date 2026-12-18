import { replayCorrections, type CorrectionChange } from "@/modules/attendance/correction-domain";
import { correctionRequests } from "@/db/schema";
import { parseSettings } from "@/modules/policy/settings";
import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { attendanceEvents, attendanceCorrections, employeePolicyAssignments, workPolicies, holidayCalendars, holidays, workSchedules, leaveRecords, workSessions } from "@/db/schema";
import { dayAfter, midnight, type DayContext } from "./engine";
import { effectivePartialKind, leaveMinutesOf, partialLeaveKind, partialLeaveRules } from "@/modules/policy/leave";
import { COMMON_CALENDAR_ID, commonDay, isStatutoryHoliday } from "@/modules/calendar/common";
export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export async function loadInput(tx: Tx, source: Pick<typeof workSessions.$inferSelect, "id" | "employeeId" | "workDate" | "clockOutAt">, asOf: Date, proposed?: { id: string; changes: CorrectionChange[] }) {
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
  return { events, asOf: end, days, evidence: { assignments, calendars, calendarHolidays, schedules, leaves, approvedRequests, originalEvents, corrections: corrections.filter(c => events.some(e => e.id === c.eventId)) } };
}
