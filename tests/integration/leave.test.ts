import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPool } from "../fixtures";
import { seedPayroll, setEmployment } from "../payroll-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool(); process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BETTER_AUTH_URL = "http://localhost:3002";
process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const { getDb } = await import("../../src/db");
const { createLeave, updateLeave, cancelLeave, getLeaves, previewLeave } = await import("../../src/modules/leave/service");
const { leaveHttp } = await import("../../src/modules/leave/http");
const { runPayroll } = await import("../../src/modules/payroll/calculation-service");
const admin: Principal = { userId: "admin", employeeId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
const kst = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(" ", "T");
beforeEach(async () => {
  await seedPayroll(pool);
  await pool.query("TRUNCATE holiday_calendars, calendar_changes, leave_records CASCADE");
  await pool.query("INSERT INTO holiday_calendars(id,name,timezone) VALUES('common-holidays','공통 휴일 캘린더','Asia/Seoul')");
  await pool.query("INSERT INTO holidays(id,calendar_id,holiday_date,name,holiday_type,source) VALUES('h1','common-holidays','2026-11-16','회사 휴일','COMPANY','MANUAL')");
});
afterAll(async () => { await pool.query("TRUNCATE holiday_calendars, calendar_changes, leave_records CASCADE"); await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
const input = (extra: Record<string, unknown> = {}) => ({ employeeId: "employee", leaveType: "ANNUAL", from: "2026-11-12", to: "2026-11-17", note: "가족 행사", ...extra });
const revision = async (employeeId = "employee") => (await getLeaves(admin, employeeId)).revision;
const rows = async () => (await pool.query("SELECT * FROM leave_records ORDER BY start_at")).rows;
describe("휴가 수동 등록 (API 연동 전 임시)", () => {
  it("기간으로 등록하면 근무일만 하루씩 저장하고 휴일·주말은 제외한다", async () => {
    const preview = await previewLeave(admin, input());
    expect(preview.records.map(r => r.day)).toEqual(["2026-11-12", "2026-11-13", "2026-11-17"]);
    expect(preview.warnings[0]).toContain("휴일·휴무일 3일");
    const result = await createLeave(admin, input(), await revision());
    expect(result.count).toBe(3);
    const saved = await rows();
    expect(saved.map(r => [r.leave_type, r.approved_status, r.source, r.external_leave_id, r.note])).toEqual(Array(3).fill(["ANNUAL", "APPROVED", "MANUAL", null, "가족 행사"]));
    expect(new Set(saved.map(r => r.group_id)).size).toBe(1);
    expect(kst(saved[0].start_at)).toBe("2026-11-12T00:00:00"); expect(kst(saved[0].end_at)).toBe("2026-11-13T00:00:00");
    const history = (await pool.query("SELECT kind,reason,before,after FROM calendar_changes")).rows;
    expect(history).toHaveLength(1); expect(history[0]).toMatchObject({ kind: "leave", reason: "가족 행사", before: [] }); expect(history[0].after).toHaveLength(3);
    const view = await getLeaves(admin, "employee");
    expect(view.registrations).toHaveLength(1); expect(view.registrations[0]).toMatchObject({ leaveType: "ANNUAL", from: "2026-11-12", to: "2026-11-17", days: 3, editable: true, source: "MANUAL" });
  });
  it("반차·반반차 시각은 정책의 출근 시작(유연근무) 기준으로 자동 계산한다", async () => {
    await createLeave(admin, input({ leaveType: "HALF_DAY", leavePart: "AM", from: "2026-11-12", to: "2026-11-12" }), await revision());
    await createLeave(admin, input({ leaveType: "QUARTER_DAY", leavePart: "PM", from: "2026-11-13", to: "2026-11-13" }), await revision());
    const [half, quarter] = await rows();
    expect([kst(half.start_at), kst(half.end_at), half.leave_part]).toEqual(["2026-11-12T08:00:00", "2026-11-12T12:00:00", "AM"]);
    expect([kst(quarter.start_at), kst(quarter.end_at), quarter.leave_part]).toEqual(["2026-11-13T15:00:00", "2026-11-13T17:00:00", "PM"]);
    await pool.query("UPDATE work_policies SET clock_in_from='09:00'");
    await createLeave(admin, input({ leaveType: "HALF_DAY", leavePart: "PM", from: "2026-11-17", to: "2026-11-17" }), await revision());
    const third = (await rows())[2]; expect([kst(third.start_at), kst(third.end_at)]).toEqual(["2026-11-17T14:00:00", "2026-11-17T18:00:00"]);
  });
  it("시간 휴가는 하루 1건, 2·4·6시간을 오전·오후에 붙여서 저장하고 분할 사용을 거절한다", async () => {
    const hourly = (extra: Record<string, unknown>) => input({ leaveType: "HOURLY", leavePart: "AM", hours: 2, from: "2026-11-12", to: "2026-11-12", ...extra });
    const preview = await previewLeave(admin, hourly({ hours: 6 }));
    expect(preview.records).toHaveLength(1);
    await createLeave(admin, hourly({ hours: 2 }), await revision());
    await createLeave(admin, hourly({ hours: 6, leavePart: "PM", from: "2026-11-13", to: "2026-11-13" }), await revision());
    const [first, second] = await rows();
    expect([first.leave_type, first.leave_part, kst(first.start_at), kst(first.end_at)]).toEqual(["HOURLY", "AM", "2026-11-12T08:00:00", "2026-11-12T10:00:00"]);
    expect([kst(second.start_at), kst(second.end_at)]).toEqual(["2026-11-13T11:00:00", "2026-11-13T17:00:00"]);
    // 같은 날 두 번째 시간 휴가·반차는 분할 사용이므로 거절한다.
    await expect(createLeave(admin, hourly({ hours: 2, leavePart: "PM" }), await revision())).rejects.toMatchObject({ status: 409 });
    await expect(createLeave(admin, hourly({ leaveType: "HALF_DAY", leavePart: "PM", hours: undefined }), await revision())).rejects.toMatchObject({ status: 409 });
    // 허용 시간 밖·휴일·주말·기간 입력은 거절한다.
    for (const bad of [{ hours: 3 }, { hours: 8 }, { from: "2026-11-16", to: "2026-11-16" }, { from: "2026-11-14", to: "2026-11-14" }, { from: "2026-11-17", to: "2026-11-18" }]) await expect(createLeave(admin, hourly(bad), await revision())).rejects.toMatchObject({ status: expect.any(Number) });
    const view = await getLeaves(admin, "employee");
    expect(view.registrations.map(r => [r.leaveType, r.hours])).toEqual(expect.arrayContaining([["HOURLY", 2], ["HOURLY", 6]]));
    // 수정은 기존 등록을 취소하고 새 시간으로 교체한다.
    const key = view.registrations.find(r => r.hours === 2)!.key;
    await updateLeave(admin, key, hourly({ hours: 4 }), await revision());
    expect((await getLeaves(admin, "employee")).registrations.filter(r => r.status === "APPROVED").map(r => r.hours).sort()).toEqual([4, 6]);
  });
  it("휴일·휴무일 반차, 근무일 없는 기간, 같은 날 중복 등록을 거절한다", async () => {
    await expect(createLeave(admin, input({ leaveType: "HALF_DAY", leavePart: "AM", from: "2026-11-14", to: "2026-11-14" }), await revision())).rejects.toMatchObject({ status: 400 });
    await expect(createLeave(admin, input({ from: "2026-11-14", to: "2026-11-16" }), await revision())).rejects.toMatchObject({ status: 400 });
    await createLeave(admin, input({ from: "2026-11-12", to: "2026-11-13" }), await revision());
    await expect(createLeave(admin, input({ leaveType: "HALF_DAY", leavePart: "AM", from: "2026-11-13", to: "2026-11-13" }), await revision())).rejects.toMatchObject({ status: 409, message: expect.stringContaining("2026-11-13") });
    expect(await rows()).toHaveLength(2);
  });
  it("수정은 기존 등록을 취소 처리하고 새 등록으로 교체하며 이력을 보존한다", async () => {
    await createLeave(admin, input(), await revision());
    const key = (await getLeaves(admin, "employee")).registrations[0].key;
    const result = await updateLeave(admin, key, input({ leaveType: "UNPAID_LEAVE", from: "2026-11-13", to: "2026-11-13", note: "무급 전환" }), await revision());
    expect(result.count).toBe(1);
    const all = await rows();
    expect(all.filter(r => r.approved_status === "CANCELLED")).toHaveLength(3); expect(all.filter(r => r.approved_status === "APPROVED").map(r => r.leave_type)).toEqual(["UNPAID_LEAVE"]);
    const history = (await pool.query("SELECT reason,before,after FROM calendar_changes ORDER BY created_at")).rows;
    expect(history.map(h => h.reason)).toEqual(["가족 행사", "무급 전환"]); expect(history[1].before).toHaveLength(3); expect(history[1].after).toHaveLength(1);
  });
  it("취소는 사유가 필요하고 한 번만 가능하며 연동·기존 데이터는 변경할 수 없다", async () => {
    await createLeave(admin, input(), await revision());
    const key = (await getLeaves(admin, "employee")).registrations[0].key;
    await expect(cancelLeave(admin, "employee", key, " ", await revision())).rejects.toMatchObject({ status: 400 });
    await cancelLeave(admin, "employee", key, "일정 변경", await revision());
    expect((await rows()).every(r => r.approved_status === "CANCELLED")).toBe(true);
    await expect(cancelLeave(admin, "employee", key, "재취소", await revision())).rejects.toMatchObject({ status: 409 });
    await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('legacy','employee','ANNUAL','2026-11-19T00:00:00+09:00','2026-11-20T00:00:00+09:00','APPROVED')");
    await pool.query("INSERT INTO leave_records(id,employee_id,external_leave_id,leave_type,start_at,end_at,approved_status,source) VALUES('dao','employee','dao-1','ANNUAL','2026-11-23T00:00:00+09:00','2026-11-24T00:00:00+09:00','APPROVED','DAOFFICE')");
    const view = await getLeaves(admin, "employee");
    expect(view.registrations.filter(r => r.status === "APPROVED").map(r => [r.source, r.editable]).sort()).toEqual([["DAOFFICE", false], ["LEGACY", false]]);
    await expect(cancelLeave(admin, "employee", "single:legacy", "변경", view.revision)).rejects.toMatchObject({ status: 409 });
    await expect(cancelLeave(admin, "employee", "single:dao", "변경", view.revision)).rejects.toMatchObject({ status: 409 });
  });
  it("조회 후 다른 변경이 저장되면 오래된 화면의 저장을 거절한다", async () => {
    const stale = await revision();
    await createLeave(admin, input({ from: "2026-11-12", to: "2026-11-12" }), stale);
    await expect(createLeave(admin, input({ from: "2026-11-13", to: "2026-11-13" }), stale)).rejects.toMatchObject({ status: 409 });
  });
  it("관리자만 사용할 수 있고 API는 인증·출처·JSON을 검사한다", async () => {
    for (const roles of [["EMPLOYEE"], ["MANAGER"]] as const) {
      const actor = { ...admin, roles: [...roles] } as Principal;
      await expect(getLeaves(actor, "employee")).rejects.toMatchObject({ status: 403 });
      await expect(createLeave(actor, input(), "x")).rejects.toMatchObject({ status: 403 });
    }
    expect((await leaveHttp(new Request("http://localhost:3002/api/admin/leave?employeeId=employee"))).status).toBe(401);
  });
  it("무급휴가는 기본급에서 공제하고 연차일은 결근으로 보지 않는다", async () => {
    // 재직 11/12(목)~11/16(월): 12 무급휴가, 13 근무, 14·15 주말, 16 회사 휴일 → 지급 4/30일.
    await setEmployment(pool, "2026-11-12", "2026-11-17");
    await createLeave(admin, input({ leaveType: "UNPAID_LEAVE", from: "2026-11-12", to: "2026-11-12" }), await revision());
    await createLeave(admin, input({ from: "2026-11-17", to: "2026-11-17" }), await revision());
    const r = await runPayroll(getDb(), admin, "employee", "2026-11");
    expect(r.result?.proration).toMatchObject({ coveredDays: 6, unpaidLeaveDates: ["2026-11-12"], absentDates: [], payableDays: 5 });
    expect(r.calculation.regularPay).toBe("500000");
    // 연차 등록을 취소하면 같은 날이 결근으로 공제된다.
    const key = (await getLeaves(admin, "employee")).registrations.find(g => g.leaveType === "ANNUAL")!.key;
    await cancelLeave(admin, "employee", key, "취소", await revision());
    const after = await runPayroll(getDb(), admin, "employee", "2026-11");
    expect(after.result?.proration).toMatchObject({ absentDates: ["2026-11-17"], payableDays: 4 }); expect(after.calculation.regularPay).toBe("400000");
  });
});
