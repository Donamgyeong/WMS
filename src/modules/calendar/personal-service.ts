import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { getAttendance } from "@/modules/attendance/service";
import { workDate } from "@/modules/attendance/domain";
import { getWorktime } from "@/modules/worktime/service";
import { loadInput } from "@/modules/worktime/repository";
import { parseSettings } from "@/modules/policy/settings";
import { leaveMinutesOf, partialLeaveKind, partialLeaveRules } from "@/modules/policy/leave";
import { active, dayAfter, estimate } from "./domain";
import { getPersonalCalendar } from "./service";
export async function getPersonalAttendance(p: Principal, range: { from: string; to: string }) {
  authorize(p);
  const report = await getWorktime(p, p.employeeId, { ...range, basis: "WORK_DATE" });
  const details = await getDb().transaction(async tx => {
    const sources = await tx.select().from(s.workSessions).where(and(eq(s.workSessions.employeeId, p.employeeId), eq(s.workSessions.calculationVersion, 1), sql`${s.workSessions.workDate} >= ${range.from}::date and ${s.workSessions.workDate} < ${range.to}::date`)).orderBy(asc(s.workSessions.workDate));
    const result = [];
    for (const source of sources) {
      const input = await loadInput(tx, source, report.asOf);
      const event = (e: { id: string; eventType: string; occurredAt: Date }) => ({ id: e.id, eventType: e.eventType, occurredAt: e.occurredAt.toISOString() });
      const requests = await tx.select({ id: s.correctionRequests.id, status: s.correctionRequests.status, reason: s.correctionRequests.reason, createdAt: s.correctionRequests.createdAt, decidedAt: s.correctionRequests.decidedAt }).from(s.correctionRequests).where(and(eq(s.correctionRequests.employeeId, p.employeeId), eq(s.correctionRequests.sessionId, source.id))).orderBy(asc(s.correctionRequests.createdAt));
      result.push({ sessionId: source.id, workDate: source.workDate, originals: input.evidence.originalEvents.map(event), events: input.events.map(event), corrections: requests });
    }
    return result;
  });
  return { ...report, details };
}
export async function getPersonalEstimate(p: Principal) {
  authorize(p);
  const attendance = await getAttendance(p.employeeId);
  const now = new Date(attendance.serverNow), day = attendance.workDate;
  const calendar = await getPersonalCalendar(p, { from: day, to: dayAfter(day) });
  const policies = await getDb().select({ assignment: s.employeePolicyAssignments, policy: s.workPolicies }).from(s.employeePolicyAssignments).innerJoin(s.workPolicies, eq(s.employeePolicyAssignments.workPolicyId, s.workPolicies.id)).where(eq(s.employeePolicyAssignments.employeeId, p.employeeId));
  const applicable = policies.filter(a => active(a.assignment, day) && active(a.policy, day));
  const policy = applicable.length === 1 ? applicable[0].policy : null;
  const schedule = calendar.schedules[0];
  const leaves = calendar.leaves.filter(l => l.approvedStatus === "APPROVED");
  const kind = partialLeaveKind(leaves);
  const rules = policy && kind ? partialLeaveRules(kind, policy, parseSettings(policy.settings), leaveMinutesOf(leaves[0])) : null;
  const target = !policy || !schedule ? null : leaves.length ? rules ? rules.requiredMinutes : null : schedule.requiredWorkMinutes ?? (schedule.isWorkScheduled ? policy.dailyWorkMinutes : 0);
  const requiredRest = !policy ? null : leaves.length ? rules ? rules.requiredBreakMinutes : null : policy.breakMinutes;
  const result = estimate({ now, state: attendance.state, work: attendance.actualWorkMinutes, rest: attendance.breakMinutes, target, requiredRest });
  if (schedule && !schedule.isWorkScheduled) { result.at = null; result.reason = "근무 예정이 없는 날짜입니다. 근무 목표를 추정하지 않습니다."; }
  return { ...result, workDate: day, today: workDate(now), target, requiredRest, state: attendance.state, dayType: schedule?.dayType ?? null, isWorkScheduled: schedule?.isWorkScheduled ?? null, asOf: attendance.serverNow };
}
