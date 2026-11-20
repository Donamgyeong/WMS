import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPool, seed } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool(); process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getCalendarConfiguration, changeCalendar, getPersonalCalendar } = await import("../../src/modules/calendar/service");
const { getPersonalAttendance, getPersonalEstimate } = await import("../../src/modules/calendar/personal-service");
const { workDate } = await import("../../src/modules/attendance/domain");
const { dayAfter } = await import("../../src/modules/calendar/domain");
const employee: Principal = { userId: "employee", employeeId: "employee", name: "직원", email: "employee@example.com", roles: ["EMPLOYEE"], departmentIds: [], mustChangePassword: false };
const admin: Principal = { ...employee, userId: "admin", employeeId: "admin", roles: ["ADMIN"] };
const range = { from: "2026-11-01", to: "2026-12-01" };
async function save(values: Record<string, unknown>) {
  const { revision } = await getCalendarConfiguration(admin);
  return changeCalendar(admin, { reason: "테스트 변경", revision, ...values });
}
async function calendar() { await save({ kind: "calendar", name: "본사" }); return (await getCalendarConfiguration(admin)).calendars[0].id; }
beforeEach(async () => { await seed(pool); await seedAttendance(pool); await pool.query("TRUNCATE holiday_calendars, calendar_changes CASCADE"); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
describe("휴일·개인 일정 관리", () => {
  it("직원·부서장은 등록과 관리자 편집 데이터 조회가 불가능하다", async () => {
    for (const p of [employee, { ...employee, roles: ["MANAGER"] as Principal["roles"] }, { ...admin, mustChangePassword: true }]) {
      await expect(getCalendarConfiguration(p)).rejects.toMatchObject({ status: 403 });
      await expect(changeCalendar(p, {})).rejects.toMatchObject({ status: 403 });
    }
  });
  it("휴일 생성·변경·제외와 전후·사유·작업자를 보존한다", async () => {
    const calendarId = await calendar();
    await save({ kind: "holiday", calendarId, name: "회사 휴일", holidayDate: "2026-11-17", holidayType: "COMPANY", isPaid: null, source: "MANUAL" });
    let data = await getCalendarConfiguration(admin); const h = data.holidays[0];
    await save({ ...h, kind: "holiday", name: "변경 휴일" });
    data = await getCalendarConfiguration(admin); expect(data.holidays[0].isPaid).toBeNull();
    await save({ kind: "holiday", id: h.id, remove: true });
    data = await getCalendarConfiguration(admin); expect(data.holidays).toEqual([]);
    const history = data.changes.filter(c => c.kind === "holiday"); expect(history).toHaveLength(3);
    expect(history.every(c => c.actorId === "admin" && c.reason === "테스트 변경")).toBe(true);
    expect(JSON.stringify(history)).toContain("회사 휴일"); expect(JSON.stringify(history)).toContain("변경 휴일");
  });
  it("중복 휴일 변경 실패 시 감사 기록도 쓰지 않는다", async () => {
    const calendarId = await calendar(), h = { kind: "holiday", calendarId, name: "회사 휴일", holidayDate: "2026-11-17", holidayType: "COMPANY", isPaid: null, source: "MANUAL" };
    await save(h); await expect(save(h)).rejects.toThrow();
    expect((await getCalendarConfiguration(admin)).changes).toHaveLength(2);
  });
  it("동시 등록은 동일 revision 중 한 요청만 저장한다", async () => {
    const { revision } = await getCalendarConfiguration(admin);
    const result = await Promise.allSettled(["A", "B"].map(name => changeCalendar(admin, { kind: "calendar", name, revision, reason: "동시 등록" })));
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const rejected = result.find(r => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.status).toBe(409);
  });
  it("배정 유효 기간·본인 범위·다른 캘린더 중첩 배정을 지킨다", async () => {
    const calendarId = await calendar();
    await save({ kind: "assignment", employeeId: "employee", calendarId, effectiveFrom: "2026-11-10", effectiveTo: "2026-11-20" });
    await expect(save({ kind: "assignment", employeeId: "employee", calendarId, effectiveFrom: "2026-11-19", effectiveTo: null })).rejects.toMatchObject({ status: 409 });
    await save({ kind: "assignment", employeeId: "employee", calendarId, effectiveFrom: "2026-11-20", effectiveTo: null });
    await save({ kind: "holiday", calendarId, name: "회사 휴일", holidayDate: "2026-11-12", holidayType: "COMPANY", isPaid: null, source: "MANUAL" });
    expect((await getPersonalCalendar(employee, range)).holidays).toHaveLength(1);
    expect((await getPersonalCalendar(admin, range)).holidays).toEqual([]);
    await expect(save({ kind: "calendar", id: calendarId, remove: true })).rejects.toMatchObject({ status: 409 });
    await save({ kind: "calendar", name: "추가" });
    const extra = (await getCalendarConfiguration(admin)).calendars.find(c => c.id !== calendarId)!;
    await save({ kind: "assignment", employeeId: "employee", calendarId: extra.id, effectiveFrom: "2026-11-10", effectiveTo: null });
  });
  it("기간 밖 휴일과 지원하지 않는 시간대는 적용하지 않는다", async () => {
    const calendarId = await calendar();
    await save({ kind: "assignment", employeeId: "employee", calendarId, effectiveFrom: "2026-11-10", effectiveTo: "2026-11-20" });
    for (const holidayDate of ["2026-11-09", "2026-11-10", "2026-11-20"]) await save({ kind: "holiday", calendarId, name: holidayDate, holidayDate, holidayType: "PUBLIC", isPaid: null, source: "MANUAL" });
    expect((await getPersonalCalendar(employee, range)).holidays.map(h => h.holidayDate)).toEqual(["2026-11-10"]);
    await pool.query("update holiday_calendars set timezone='America/New_York' where id=$1", [calendarId]);
    const result = await getPersonalCalendar(employee, range); expect(result.holidays).toEqual([]); expect(result.warnings).toHaveLength(1);
  });
  it("일괄 근무 등록은 전부 원자적으로 처리하며 기존 근태를 보존한다", async () => {
    const input = { kind: "schedule", employeeIds: ["employee", "admin"], from: "2026-11-14", to: "2026-11-16", dayType: "WORKDAY", requiredWorkMinutes: 480, isWorkScheduled: true };
    await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) values('preserved','employee','2026-11-14','2026-11-14T09:00:00+09','2026-11-14T18:00:00+09',1,'standard','{\"original\":true}','UNRESOLVED')");
    const snapshot = (await pool.query("select * from work_sessions where id='preserved'")).rows;
    await save(input); expect((await getCalendarConfiguration(admin)).schedules).toHaveLength(4);
    await expect(save({ ...input, employeeIds: ["employee", "missing"], dayType: "DAY_OFF", requiredWorkMinutes: 0, isWorkScheduled: false })).rejects.toMatchObject({ status: 404 });
    expect((await getPersonalCalendar(employee, range)).schedules.map(s => s.dayType)).toEqual(["WORKDAY", "WORKDAY"]);
    await save({ ...input, employeeIds: ["employee"], dayType: "DAY_OFF", requiredWorkMinutes: 0, isWorkScheduled: false });
    const data = await getCalendarConfiguration(admin), own = data.schedules.find(s => s.employeeId === "employee")!;
    await save({ kind: "schedule", id: own.id, remove: true });
    expect((await getCalendarConfiguration(admin)).schedules).toHaveLength(3);
    expect((await pool.query("select * from work_sessions where id='preserved'")).rows).toEqual(snapshot);
  });
  it("본인 근태 상세에는 타인 이벤트·검증 증거·임금이 포함되지 않는다", async () => {
    for (const id of ["employee", "admin"]) {
      await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,calculation_version,work_policy_id,input_snapshot,status) values($1,$1,'2026-11-12','2026-11-12T09:00:00+09',1,'standard','{}','OPEN')", [id]);
      await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values($1,$1,$1,'CLOCK_IN','2026-11-12T09:00:00+09','PC','ACCEPTED','{\"ip\":\"secret-evidence\"}',$1)", [id]);
    }
    const result = await getPersonalAttendance(employee, range);
    expect(result.details).toHaveLength(1); expect(result.details[0].events[0].id).toBe("employee");
    expect(JSON.stringify(result)).not.toMatch(/secret-evidence|verificationEvidence|payroll|hourlyRate/);
  });
  it("미등록 일정과 반차 휴게 미정은 예상 시각을 보류한다", async () => {
    const today = workDate(new Date());
    expect((await getPersonalEstimate(employee)).at).toBeNull();
    await save({ kind: "schedule", employeeIds: ["employee"], from: today, to: dayAfter(today), dayType: "WORKDAY", requiredWorkMinutes: 480, isWorkScheduled: true });
    await pool.query("insert into leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) values('half','employee','HALF_DAY',$1,$2,'APPROVED')", [`${today}T09:00:00+09:00`, `${today}T13:00:00+09:00`]);
    const result = await getPersonalEstimate(employee); expect(result.at).toBeNull(); expect(result.requiredRest).toBeNull(); expect(result.target).toBe(240);
  });
});
