import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { leaveMinutesOf } from "@/modules/policy/leave";
import { parseSettings } from "@/modules/policy/settings";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
import { midnight } from "@/modules/worktime/engine";
import { workDate } from "@/modules/attendance/domain";
import { dayAfter } from "@/modules/calendar/domain";
import { fullDayWindow, isPartialType, leaveWorkdays, LeaveError, partialLeaveWindow, parseLeaveInput, type LeaveInput, type ManualLeaveType } from "./domain";
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = typeof s.leaveRecords.$inferSelect;
const active = (e: { effectiveFrom: string; effectiveTo: string | null }, d: string) => e.effectiveFrom <= d && (!e.effectiveTo || d < e.effectiveTo);
const groupKey = (r: Row) => r.groupId ?? `single:${r.id}`;
export type PlannedRecord = { day: string; startAt: string; endAt: string };
/** 기간 입력을 근무일별 저장 레코드로 바꾼다. 연차·무급휴가는 근무일만, 반차는 정책의 표준 시각으로 계산한다. */
async function plan(tx: Tx, input: LeaveInput, ignoreGroup?: string) {
  const [employee] = await tx.select({ id: s.employees.id }).from(s.employees).where(eq(s.employees.id, input.employeeId));
  if (!employee) throw new LeaveError(404, "직원을 찾을 수 없습니다.");
  const holidays = await tx.select({ holidayDate: s.holidays.holidayDate }).from(s.holidays).where(eq(s.holidays.calendarId, COMMON_CALENDAR_ID));
  const assignments = await tx.select({ assignment: s.employeePolicyAssignments, policy: s.workPolicies }).from(s.employeePolicyAssignments).innerJoin(s.workPolicies, eq(s.employeePolicyAssignments.workPolicyId, s.workPolicies.id)).where(eq(s.employeePolicyAssignments.employeeId, input.employeeId));
  const policiesOn = (d: string) => assignments.filter(a => active(a.assignment, d) && active(a.policy, d));
  const { workdays, skipped } = leaveWorkdays(input.from, input.to, holidays, d => { const p = policiesOn(d); return p.length === 1 ? parseSettings(p[0].policy.settings).restWeekdays : undefined; });
  if (!workdays.length) throw new LeaveError(400, "선택한 기간에 근무일이 없습니다. 휴일·휴무일에는 휴가를 등록하지 않습니다.");
  if (isPartialType(input.leaveType) && skipped.length) throw new LeaveError(400, "휴일·휴무일에는 반차·반반차·시간 휴가를 등록할 수 없습니다.");
  const records: PlannedRecord[] = workdays.map(day => {
    if (!isPartialType(input.leaveType)) return { day, ...iso(fullDayWindow(day)) };
    const p = policiesOn(day);
    if (p.length !== 1) throw new LeaveError(409, `${day}에 적용되는 근무정책이 없거나 둘 이상이어서 휴가 시각을 계산할 수 없습니다.`);
    return { day, ...iso(partialLeaveWindow(input.leaveType as "HALF_DAY" | "QUARTER_DAY" | "HOURLY", input.leavePart!, day, p[0].policy, input.hours)) };
  });
  // 하루에 휴가는 1건만 허용한다. 반차+반차처럼 합쳐서 하루가 되는 조합도 계산 기준이 없어 막는다.
  const existing = await tx.select().from(s.leaveRecords).where(and(eq(s.leaveRecords.employeeId, input.employeeId), inArray(s.leaveRecords.approvedStatus, ["PENDING", "APPROVED"]), sql`${s.leaveRecords.startAt} < ${midnight(dayAfter(input.to))} and ${s.leaveRecords.endAt} > ${midnight(input.from)}`));
  const conflicts = records.filter(r => existing.some(e => groupKey(e) !== ignoreGroup && e.startAt < midnight(dayAfter(r.day)) && e.endAt > midnight(r.day)));
  if (conflicts.length) throw new LeaveError(409, `이미 휴가가 등록된 날짜가 있습니다: ${conflicts.slice(0, 5).map(c => c.day).join(", ")}${conflicts.length > 5 ? " 외" : ""}`);
  // 확정 정산과 겹치면 금액은 바뀌지 않으므로 별도 정정 검토가 필요하다는 안내만 한다.
  const finalized = await tx.select({ from: s.payrollPeriods.periodStart, to: s.payrollPeriods.periodEnd }).from(s.payrollPeriods).where(and(eq(s.payrollPeriods.status, "FINALIZED"), sql`${s.payrollPeriods.periodStart} <= ${input.to}::date and ${s.payrollPeriods.periodEnd} > ${input.from}::date`));
  const warnings = [
    ...(skipped.length ? [`휴일·휴무일 ${skipped.length}일(${skipped.slice(0, 5).map(k => k.day).join(", ")}${skipped.length > 5 ? " 외" : ""})은 휴가에서 제외했습니다.`] : []),
    ...(finalized.length ? [`확정된 정산월(${finalized.map(f => f.from.slice(0, 7)).join(", ")})과 겹칩니다. 확정 정산은 바뀌지 않으며 별도 정정 검토가 필요합니다.`] : []),
  ];
  return { records, skipped, warnings };
}
const iso = (w: { startAt: Date; endAt: Date }) => ({ startAt: w.startAt.toISOString(), endAt: w.endAt.toISOString() });
async function employeeRows(tx: Tx | Db, employeeId: string) {
  return tx.select().from(s.leaveRecords).where(eq(s.leaveRecords.employeeId, employeeId)).orderBy(asc(s.leaveRecords.startAt), asc(s.leaveRecords.id));
}
const revisionOf = (rows: Row[]) => createHash("sha256").update(JSON.stringify(rows.map(r => [r.id, r.approvedStatus, r.startAt, r.endAt, r.leaveType, r.leavePart, r.groupId]))).digest("hex");
/** 직원의 휴가를 등록(그룹) 단위로 묶어 돌려준다. 수동 등록 건만 수정·취소할 수 있다. */
export async function getLeaves(p: Principal, employeeId: string) {
  authorize(p, "ADMIN");
  const db = getDb();
  const rows = await employeeRows(db, employeeId);
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(groupKey(r), [...(groups.get(groupKey(r)) ?? []), r]);
  const registrations = [...groups.entries()].map(([key, list]) => {
    const first = list[0], last = list[list.length - 1];
    return { key, leaveType: first.leaveType, leavePart: first.leavePart, from: workDate(first.startAt), to: workDate(new Date(last.endAt.getTime() - 1)), days: list.length, status: first.approvedStatus, source: first.source, editable: first.source === "MANUAL" && list.every(r => r.approvedStatus === "APPROVED") && list.length > 0, hours: first.leaveType === "HOURLY" ? leaveMinutesOf(first) / 60 : null, note: first.note, startAt: first.startAt.toISOString(), endAt: first.endAt.toISOString() };
  }).sort((a, b) => b.from.localeCompare(a.from));
  return { employeeId, registrations, revision: revisionOf(rows) };
}
export async function previewLeave(p: Principal, input: unknown, replaceKey?: string) {
  authorize(p, "ADMIN");
  const parsed = parseLeaveInput(input);
  return getDb().transaction(async tx => { await tx.execute(sql`set transaction isolation level repeatable read`); return { input: parsed, ...await plan(tx, parsed, replaceKey) }; });
}
async function audit(tx: Tx, p: Principal, reason: string, before: unknown[], after: unknown[]) {
  await tx.insert(s.calendarChanges).values({ id: randomUUID(), actorId: p.employeeId, kind: "leave", reason, before, after });
}
const requireRevision = (rows: Row[], revision: unknown) => { if (typeof revision !== "string" || revision !== revisionOf(rows)) throw new LeaveError(409, "다른 변경이 저장되었습니다. 휴가 목록을 다시 조회하세요."); };
const lock = (tx: Tx) => tx.execute(sql`lock table leave_records in share row exclusive mode`);
const message = "저장했습니다. 기존 근태 계산·정산은 변경하지 않았습니다. 근태·임금 재계산은 별도로 실행하세요.";
function toValues(input: LeaveInput, planned: PlannedRecord[], groupId: string): (typeof s.leaveRecords.$inferInsert)[] {
  return planned.map(r => ({ id: randomUUID(), employeeId: input.employeeId, externalLeaveId: null, leaveType: input.leaveType as ManualLeaveType, leavePart: input.leavePart, startAt: new Date(r.startAt), endAt: new Date(r.endAt), approvedStatus: "APPROVED" as const, syncedAt: null, source: "MANUAL" as const, groupId, note: input.note }));
}
export async function createLeave(p: Principal, input: unknown, revision: unknown) {
  authorize(p, "ADMIN");
  const parsed = parseLeaveInput(input);
  return getDb().transaction(async tx => {
    await lock(tx);
    requireRevision(await employeeRows(tx, parsed.employeeId), revision);
    const planned = await plan(tx, parsed);
    const saved = await tx.insert(s.leaveRecords).values(toValues(parsed, planned.records, randomUUID())).returning();
    await audit(tx, p, parsed.note, [], saved);
    return { saved: true, count: saved.length, warnings: planned.warnings, message };
  });
}
async function editableGroup(tx: Tx, employeeId: string, key: unknown) {
  if (typeof key !== "string") throw new LeaveError(400, "대상을 확인하세요.");
  const rows = (await employeeRows(tx, employeeId)).filter(r => groupKey(r) === key);
  if (!rows.length) throw new LeaveError(404, "휴가 기록을 찾을 수 없습니다.");
  if (rows.some(r => r.source !== "MANUAL")) throw new LeaveError(409, "수동 등록 건만 수정·취소할 수 있습니다. 연동된 휴가는 다우오피스에서 변경하세요.");
  if (rows.some(r => r.approvedStatus !== "APPROVED")) throw new LeaveError(409, "이미 취소된 휴가입니다.");
  return rows;
}
/** 수정은 기존 등록을 취소 처리하고 같은 트랜잭션에서 새 등록으로 바꾼다. 이전 기록과 변경 이력은 보존된다. */
export async function updateLeave(p: Principal, key: unknown, input: unknown, revision: unknown) {
  authorize(p, "ADMIN");
  const parsed = parseLeaveInput(input);
  return getDb().transaction(async tx => {
    await lock(tx);
    requireRevision(await employeeRows(tx, parsed.employeeId), revision);
    const old = await editableGroup(tx, parsed.employeeId, key);
    const planned = await plan(tx, parsed, key as string);
    await tx.update(s.leaveRecords).set({ approvedStatus: "CANCELLED" }).where(inArray(s.leaveRecords.id, old.map(r => r.id)));
    const saved = await tx.insert(s.leaveRecords).values(toValues(parsed, planned.records, randomUUID())).returning();
    await audit(tx, p, parsed.note, old, saved);
    return { saved: true, count: saved.length, warnings: planned.warnings, message };
  });
}
export async function cancelLeave(p: Principal, employeeId: unknown, key: unknown, reason: unknown, revision: unknown) {
  authorize(p, "ADMIN");
  if (typeof employeeId !== "string" || !employeeId) throw new LeaveError(400, "직원을 확인하세요.");
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 254) throw new LeaveError(400, "취소 사유를 입력하세요(254자 이내).");
  return getDb().transaction(async tx => {
    await lock(tx);
    requireRevision(await employeeRows(tx, employeeId), revision);
    const old = await editableGroup(tx, employeeId, key);
    const cancelled = await tx.update(s.leaveRecords).set({ approvedStatus: "CANCELLED" }).where(inArray(s.leaveRecords.id, old.map(r => r.id))).returning();
    await audit(tx, p, reason.trim(), old, cancelled);
    return { saved: true, count: cancelled.length, warnings: [] as string[], message };
  });
}
