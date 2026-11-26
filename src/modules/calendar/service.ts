import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import type { Tx } from "@/modules/worktime/repository";
import { midnight } from "@/modules/worktime/engine";
import { CalendarError, dayAfter, parseChange } from "./domain";
import { COMMON_CALENDAR_ID, commonDay } from "./common";
import { parseSettings } from "@/modules/policy/settings";
async function snapshot(db: Tx | ReturnType<typeof getDb>) {
  const calendars = await db.select().from(s.holidayCalendars).orderBy(asc(s.holidayCalendars.id));
  const holidays = await db.select().from(s.holidays).orderBy(asc(s.holidays.id));
  const assignments = await db.select().from(s.employeeCalendarAssignments).orderBy(asc(s.employeeCalendarAssignments.id));
  const schedules = await db.select().from(s.workSchedules).orderBy(asc(s.workSchedules.id));
  const revision = createHash("sha256").update(JSON.stringify({ calendars, holidays, assignments, schedules })).digest("hex");
  return { calendars, holidays, assignments, schedules, revision };
}
export async function getCalendarConfiguration(p: Principal) {
  authorize(p, "ADMIN");
  return getDb().transaction(async tx => {
    await tx.execute(sql`set transaction isolation level repeatable read`);
    const data = await snapshot(tx);
    const employees = await tx.select({ id: s.employees.id, name: s.user.name }).from(s.employees).innerJoin(s.user, eq(s.employees.userId, s.user.id)).orderBy(asc(s.user.name));
    const changes = await tx.select().from(s.calendarChanges).orderBy(desc(s.calendarChanges.createdAt)).limit(30);
    return { ...data, employees, changes };
  });
}
export async function changeCalendar(p: Principal, input: unknown) {
  authorize(p, "ADMIN");
  const change = parseChange(input);
  if (change.kind !== "holiday") throw new CalendarError(400, "공통 캘린더에는 휴일만 등록할 수 있습니다.");
  if (!change.remove && change.values.calendarId !== COMMON_CALENDAR_ID) throw new CalendarError(400, "공통 휴일 캘린더를 사용하세요.");
  return getDb().transaction(async tx => {
    await tx.execute(sql`lock table holiday_calendars, holidays, employee_calendar_assignments, work_schedules in share row exclusive mode`);
    const before = await snapshot(tx);
    if (before.revision !== change.revision) throw new CalendarError(409, "일정이 변경되었습니다. 편집 데이터를 새로고침하세요.");
    const v = change.values;
    const requireCalendar = (id: string) => { if (!before.calendars.some(c => c.id === id)) throw new CalendarError(404, "캘린더를 찾을 수 없습니다."); };
    let oldRows: unknown[] = [], newRows: unknown[] = [];
    if (change.kind === "calendar") {
      const old = before.calendars.find(c => c.id === change.id);
      if (change.id && !old) throw new CalendarError(404, "캘린더를 찾을 수 없습니다.");
      oldRows = old ? [old] : [];
      if (change.remove) {
        if (before.holidays.some(h => h.calendarId === change.id) || before.assignments.some(a => a.calendarId === change.id)) throw new CalendarError(409, "휴일 또는 배정이 있는 캘린더는 제외할 수 없습니다.");
        await tx.delete(s.holidayCalendars).where(eq(s.holidayCalendars.id, change.id));
      } else {
        const values = { id: change.id || randomUUID(), name: v.name as string, timezone: "Asia/Seoul" };
        newRows = await tx.insert(s.holidayCalendars).values(values).onConflictDoUpdate({ target: s.holidayCalendars.id, set: { name: values.name } }).returning();
      }
    } else if (change.kind === "holiday") {
      const old = before.holidays.find(h => h.id === change.id);
      if (change.id && !old) throw new CalendarError(404, "휴일을 찾을 수 없습니다.");
      oldRows = old ? [old] : [];
      if (change.remove) {
        if (before.schedules.some(a => a.holidayId === change.id)) throw new CalendarError(409, "개인 일정에서 참조하는 휴일은 제외할 수 없습니다.");
        await tx.delete(s.holidays).where(eq(s.holidays.id, change.id));
      } else {
        requireCalendar(v.calendarId as string);
        if (old && before.schedules.some(a => a.holidayId === old.id) && (old.calendarId !== v.calendarId || old.holidayDate !== v.holidayDate)) throw new CalendarError(409, "개인 일정이 참조하는 휴일의 날짜·캘린더는 변경할 수 없습니다.");
        const values = { ...v, id: change.id || randomUUID() } as typeof s.holidays.$inferInsert;
        newRows = await tx.insert(s.holidays).values(values).onConflictDoUpdate({ target: s.holidays.id, set: values }).returning();
      }
    } else if (change.kind === "assignment") {
      const old = before.assignments.find(a => a.id === change.id);
      if (change.id && !old) throw new CalendarError(404, "배정을 찾을 수 없습니다.");
      oldRows = old ? [old] : [];
      if (change.remove) await tx.delete(s.employeeCalendarAssignments).where(eq(s.employeeCalendarAssignments.id, change.id));
      else {
        requireCalendar(v.calendarId as string);
        const values = { ...v, id: change.id || randomUUID() } as typeof s.employeeCalendarAssignments.$inferInsert;
        if (before.assignments.some(a => a.id !== change.id && a.employeeId === values.employeeId && a.calendarId === values.calendarId && a.effectiveFrom < (values.effectiveTo ?? "9999-12-31") && (!a.effectiveTo || a.effectiveTo > values.effectiveFrom))) throw new CalendarError(409, "직원의 캘린더 배정 기간이 겹칩니다.");
        newRows = await tx.insert(s.employeeCalendarAssignments).values(values).onConflictDoUpdate({ target: s.employeeCalendarAssignments.id, set: values }).returning();
      }
    } else if (change.remove) {
      const old = before.schedules.find(a => a.id === change.id);
      if (!old) throw new CalendarError(404, "개인 일정을 찾을 수 없습니다.");
      oldRows = [old];
      await tx.delete(s.workSchedules).where(eq(s.workSchedules.id, change.id));
    } else {
      if (change.id) throw new CalendarError(400, "개인 일정은 직원·날짜로 변경하세요.");
      for (const employeeId of v.employeeIds as string[]) {
        const [employee] = await tx.select().from(s.employees).where(eq(s.employees.id, employeeId));
        if (!employee) throw new CalendarError(404, "직원을 찾을 수 없습니다.");
        for (let workDate = v.from as string; workDate < (v.to as string); workDate = dayAfter(workDate)) {
          const old = before.schedules.find(a => a.employeeId === employeeId && a.workDate === workDate);
          if (old) oldRows.push(old);
          const values = { id: old?.id ?? randomUUID(), employeeId, workDate, dayType: v.dayType as "WORKDAY" | "HOLIDAY" | "DAY_OFF", requiredWorkMinutes: v.requiredWorkMinutes as number | null, isWorkScheduled: v.isWorkScheduled as boolean, holidayId: null };
          newRows.push(...await tx.insert(s.workSchedules).values(values).onConflictDoUpdate({ target: [s.workSchedules.employeeId, s.workSchedules.workDate], set: values }).returning());
        }
      }
    }
    await tx.insert(s.calendarChanges).values({ id: randomUUID(), actorId: p.employeeId, kind: change.kind, reason: change.reason, before: oldRows, after: newRows });
    return { saved: true, message: "저장했습니다. 기존 근태 계산·정산은 변경하지 않았습니다. 과거 일정 변경 시 관리자 근태 재계산 및 임금 재계산이 필요합니다." };
  });
}
export async function getPersonalCalendar(p: Principal, range: { from: string; to: string }) {
  authorize(p);
  const db = getDb();
  const holidays = await db.select().from(s.holidays).where(and(eq(s.holidays.calendarId, COMMON_CALENDAR_ID), sql`${s.holidays.holidayDate} >= ${range.from}::date and ${s.holidays.holidayDate} < ${range.to}::date`)).orderBy(asc(s.holidays.holidayDate));
  const assigned = await db.select({ from: s.employeePolicyAssignments.effectiveFrom, to: s.employeePolicyAssignments.effectiveTo, settings: s.workPolicies.settings }).from(s.employeePolicyAssignments).innerJoin(s.workPolicies, eq(s.employeePolicyAssignments.workPolicyId, s.workPolicies.id)).where(eq(s.employeePolicyAssignments.employeeId, p.employeeId));
  const schedules = [];
  for (let date = range.from; date < range.to; date = dayAfter(date)) {
    const active = assigned.filter(a => a.from <= date && (!a.to || a.to > date));
    const dayType = commonDay(date, holidays, active.length === 1 ? parseSettings(active[0].settings).restWeekdays : undefined);
    schedules.push({ id: `common-${date}`, employeeId: p.employeeId, workDate: date, dayType, isWorkScheduled: dayType === "WORKDAY", requiredWorkMinutes: dayType === "WORKDAY" ? null : 0, holidayId: holidays.find(h => h.holidayDate === date)?.id ?? null });
  }
  const leaves = await db.select({ id: s.leaveRecords.id, leaveType: s.leaveRecords.leaveType, leavePart: s.leaveRecords.leavePart, startAt: s.leaveRecords.startAt, endAt: s.leaveRecords.endAt, approvedStatus: s.leaveRecords.approvedStatus }).from(s.leaveRecords).where(and(eq(s.leaveRecords.employeeId, p.employeeId), sql`${s.leaveRecords.startAt} < ${midnight(range.to)} and ${s.leaveRecords.endAt} > ${midnight(range.from)}`));
  return { ...range, schedules, holidays, leaves, warnings: [] as string[] };
}
