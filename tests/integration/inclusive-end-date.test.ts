import { beforeEach, afterAll, describe, expect, it } from "vitest";
import { testPool, seed } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getDb } = await import("../../src/db");
const { changeConfiguration, getConfiguration } = await import("../../src/modules/admin-management/service");
const { getCompensation, changeCompensation } = await import("../../src/modules/payroll/service");
const { getManagement } = await import("../../src/modules/workspace/management-service");
const { parseManagementQuery } = await import("../../src/modules/workspace/management-domain");
const db = getDb();
const admin: Principal = { userId: "admin", employeeId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const contract = async (values: Record<string, unknown>, previousId?: string) =>
  changeCompensation(db, admin, "employee", "contracts", previousId, { hourlyRate: "10000", reason: "종료일 포함 검증", revision: (await getCompensation(db, admin, "employee")).revision, ...values });
const configure = async (body: Record<string, unknown>) => changeConfiguration(db, admin, { revision: (await getConfiguration(db, admin)).revision, ...body });
beforeEach(async () => {
  await seed(pool); await seedAttendance(pool);
  await pool.query("TRUNCATE payroll.payroll_periods, holiday_calendars CASCADE");
});
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
describe("종료일 포함 입력과 제외 종료 저장", () => {
  it("계약 종료일을 포함해 입력하면 다음 날을 저장하고 바로 다음 날부터 새 계약을 이을 수 있다", async () => {
    await contract({ effectiveFrom: "2026-01-01", effectiveTo: "2026-11-30" });
    expect((await pool.query("select effective_to::text from payroll.compensation_contracts where employee_id='employee'")).rows).toEqual([{ effective_to: "2026-12-01" }]);
    await contract({ effectiveFrom: "2026-12-01", effectiveTo: null, hourlyRate: "11000" });
    const data = await getCompensation(db, admin, "employee");
    expect(data.contracts.map(c => [c.effectiveFrom, c.effectiveTo, c.hourlyRate])).toEqual([["2026-01-01", "2026-12-01", "10000"], ["2026-12-01", null, "11000"]]);
  });
  it("종료일 당일은 기존 계약과 겹치고 오류 메시지는 포함 종료일로 안내한다", async () => {
    await contract({ effectiveFrom: "2026-01-01", effectiveTo: "2026-11-30" });
    await expect(contract({ effectiveFrom: "2026-11-30", effectiveTo: null })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("2026-01-01 ~ 2026-11-30") });
  });
  it("시작일과 같은 종료일은 하루 계약이고 종료일이 앞서면 거부한다", async () => {
    await contract({ effectiveFrom: "2026-02-10", effectiveTo: "2026-02-10" });
    expect((await pool.query("select effective_from::text f, effective_to::text t from payroll.compensation_contracts where employee_id='employee'")).rows).toEqual([{ f: "2026-02-10", t: "2026-02-11" }]);
    await expect(contract({ effectiveFrom: "2026-03-10", effectiveTo: "2026-03-09" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("종료일은 시작일 이상") });
  });
  it("새 계약 버전의 종료일은 기존 종료일 이하여야 한다", async () => {
    const first = await contract({ effectiveFrom: "2026-01-01", effectiveTo: "2026-11-30" });
    await expect(contract({ effectiveFrom: "2026-06-01", effectiveTo: "2026-12-01" }, first.id)).rejects.toMatchObject({ status: 409 });
    await contract({ effectiveFrom: "2026-06-01", effectiveTo: "2026-11-30" }, first.id);
    const data = await getCompensation(db, admin, "employee");
    expect(data.contracts.map(c => [c.effectiveFrom, c.effectiveTo])).toEqual([["2026-01-01", "2026-06-01"], ["2026-06-01", "2026-12-01"]]);
  });
  it("정책 적용 종료일도 포함 입력이며 하루 정책을 만들 수 있다", async () => {
    const start = future(3), end = future(9);
    const { id } = await configure({ action: "policy.create", name: "포함 정책", effectiveFrom: start, effectiveTo: end });
    const day = future(20);
    const { id: oneDay } = await configure({ action: "policy.create", name: "하루 정책", effectiveFrom: day, effectiveTo: day });
    const data = await getConfiguration(db, admin);
    expect(data.policies.find(p => p.id === id)).toMatchObject({ effectiveFrom: start, effectiveTo: addDays(end, 1) });
    expect(data.policies.find(p => p.id === oneDay)).toMatchObject({ effectiveFrom: day, effectiveTo: addDays(day, 1) });
    await expect(configure({ action: "policy.create", name: "역전 정책", effectiveFrom: day, effectiveTo: addDays(day, -1) })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("종료일은 시작일 이상") });
  });
  it("직원 정책 배정의 종료일도 포함해 정책 유효 기간 안에서 검증한다", async () => {
    const start = future(3), end = future(9);
    const { id } = await configure({ action: "policy.create", name: "배정 정책", effectiveFrom: start, effectiveTo: end });
    await configure({ action: "policy.assign", employeeId: "employee", workPolicyId: id, effectiveFrom: start, effectiveTo: end });
    expect((await pool.query("select effective_to::text t from employee_policy_assignments where work_policy_id=$1 and employee_id='employee'", [id])).rows).toEqual([{ t: addDays(end, 1) }]);
    await expect(configure({ action: "policy.assign", employeeId: "manager", workPolicyId: id, effectiveFrom: start, effectiveTo: addDays(end, 1) })).rejects.toThrow("유효 기간");
  });
});
describe("종료일 포함 조회", () => {
  it("관리 조회의 종료일 당일까지 포함하고 같은 날 조회는 하루를 보여 준다", async () => {
    const month = await getManagement(admin, "admin", "admin-attendance", parseManagementQuery(new URLSearchParams("from=2026-11-01&to=2026-11-30&employeeId=employee")));
    const daily = month.sections.find(s => s.title === "일별 집계")!.rows;
    expect(daily).toHaveLength(30);
    expect(daily.at(-1)?.workDate).toBe("2026-11-30");
    const one = await getManagement(admin, "admin", "admin-attendance", parseManagementQuery(new URLSearchParams("from=2026-11-12&to=2026-11-12&employeeId=employee")));
    expect(one.sections.find(s => s.title === "일별 집계")!.rows.map(r => r.workDate)).toEqual(["2026-11-12"]);
  });
  it("계약 목록과 정산 기간은 종료일을 포함한 표기로 보여 주고 저장값은 보존한다", async () => {
    await contract({ effectiveFrom: "2026-01-01", effectiveTo: "2026-11-30" });
    await pool.query("insert into payroll.payroll_periods(id,period_start,period_end) values('period-nov','2026-11-01','2026-12-01')");
    const query = parseManagementQuery(new URLSearchParams("from=2026-11-01&to=2026-11-30"));
    const result = await getManagement(admin, "admin", "admin-settlements", query);
    const period = result.sections.find(s => s.title === "정산 기간")!;
    expect(period.columns).toContain("종료일");
    expect(period.rows[0].cells.slice(0, 2)).toEqual(["2026-11-01", "2026-11-30"]);
    expect((await pool.query("select period_end::text e from payroll.payroll_periods where id='period-nov'")).rows).toEqual([{ e: "2026-12-01" }]);
    const contracts = JSON.stringify((await getManagement(admin, "admin", "admin-contracts", query)).sections);
    expect(contracts).toContain("2026-01-01~2026-11-30");
    expect(contracts).not.toContain("종료일 제외");
  });
});
