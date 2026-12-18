import { beforeEach, afterAll, expect, it } from "vitest";
import { seed, testPool } from "../fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getDb } = await import("../../src/db");
const { getCompensation, changeCompensation } = await import("../../src/modules/payroll/service");
const db = getDb();
const admin: Principal = { userId: "admin", employeeId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
const body = { effectiveFrom: "2026-01-01", baseSalary: "3000000.5", standardHours: "209", reason: "초기 등록" };
async function save(kind: "contracts", values = {}, id?: string) { return changeCompensation(db, admin, "employee", kind, id, { ...body, revision: (await getCompensation(db, admin, "employee")).revision, ...values }); }
beforeEach(async () => { await seed(pool); await pool.query("TRUNCATE payroll.payroll_periods CASCADE"); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
it("월 고정급여·기준시간 변경 시 기존 금액과 감사 이력을 보존한다", async () => {
  const first = await save("contracts");
  await save("contracts", { effectiveFrom: "2026-12-01", baseSalary: "3200000", standardHours: "200.5" }, first.id);
  const data = await getCompensation(db, admin, "employee");
  expect(data.contracts.map(r => [r.baseSalary, r.monthlyStandardHours, r.weeklyScheduledMinutes, r.overtimeHourlyRate, r.effectiveTo])).toEqual([["3000000.5", "209", 2400, null, "2026-12-01"], ["3200000", "200.5", 2400, null, null]]);
  expect(data.contracts.every(r => r.hourlyRate === null && r.fixedOvertimeAllowance === null)).toBe(true);
  expect((await pool.query("select metadata from payroll.audit_logs where target_id='employee'")).rows).toHaveLength(2);
});
it("포함 연장시간은 계약별로 입력하고 미입력은 960분이며 종전 시급·고정수당 입력은 거절한다", async () => {
  const first = await save("contracts");
  await save("contracts", { effectiveFrom: "2026-12-01", includedOvertimeMinutes: 600 }, first.id);
  const data = await getCompensation(db, admin, "employee");
  expect(data.contracts.map(c => c.includedOvertimeMinutes)).toEqual([960, 600]);
  expect(data.contracts.every(c => c.allocationPolicy === "UNDECIDED")).toBe(true);
  for (const includedOvertimeMinutes of [-1, 1.5, "x", 44641]) await expect(save("contracts", { effectiveFrom: "2027-01-01", includedOvertimeMinutes })).rejects.toMatchObject({ status: 400 });
  await expect(save("contracts", { effectiveFrom: "2027-01-01", hourlyRate: "10000" })).rejects.toMatchObject({ status: 400 });
  // 연장 시급은 입력하지 않고 기준시간·고정 연장시간으로 파생한다(문서 §3).
  await expect(save("contracts", { effectiveFrom: "2027-01-01", overtimeHourlyRate: "15000" })).rejects.toMatchObject({ status: 400 });
  await expect(save("contracts", { effectiveFrom: "2027-01-01", fixedOvertimeAllowance: "10000" })).rejects.toMatchObject({ status: 400 });
});
it("파트타임은 주 소정근로시간 비율로 기준시간·고정 연장시간을 환산해 저장하고 떨어지지 않으면 거절한다", async () => {
  const first = await save("contracts", { weeklyScheduledMinutes: 1440 });
  const [c] = (await getCompensation(db, admin, "employee")).contracts;
  expect([c.monthlyStandardHours, c.includedOvertimeMinutes, c.weeklyScheduledMinutes]).toEqual(["125.4", 576, 1440]);
  for (const weeklyScheduledMinutes of [0, 2401, 1000, "x"]) await expect(save("contracts", { effectiveFrom: "2027-01-01", weeklyScheduledMinutes }, first.id)).rejects.toMatchObject({ status: 400 });
});
it("동시 요청은 하나만 저장하고 오래된 버전과 중복 기간을 거절한다", async () => {
  const revision = (await getCompensation(db, admin, "employee")).revision;
  const results = await Promise.allSettled([1, 2].map(() => changeCompensation(db, admin, "employee", "contracts", undefined, { ...body, revision })));
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  await expect(save("contracts")).rejects.toMatchObject({ status: 409 });
});
it("비관리자 조회·변경과 존재하지 않는 직원을 차단한다", async () => {
  for (const role of ["EMPLOYEE", "MANAGER"] as const) {
    const actor = { ...admin, roles: [role] };
    await expect(getCompensation(db, actor, "employee")).rejects.toMatchObject({ status: 403 });
    await expect(changeCompensation(db, actor, "employee", "contracts", undefined, body)).rejects.toMatchObject({ status: 403 });
  }
  await expect(getCompensation(db, admin, "missing")).rejects.toMatchObject({ status: 404 });
});
it("감사 기록 실패 시 종료일 변경과 새 이력을 함께 롤백한다", async () => {
  const first = await save("contracts");
  const data = await getCompensation(db, admin, "employee");
  await expect(changeCompensation(db, { ...admin, employeeId: "missing" }, "employee", "contracts", first.id, { ...body, effectiveFrom: "2026-12-01", revision: data.revision })).rejects.toThrow();
  expect((await getCompensation(db, admin, "employee")).contracts).toEqual(data.contracts);
});
it("과거 변경의 정산 영향을 반환하고 확정 스냅샷을 보존한다", async () => {
  const first = await save("contracts");
  // Fixture-only policies let this test exercise already finalized historical data.
  await pool.query("update payroll.compensation_contracts set allocation_policy='TEST_ONLY',allowance_comparison_policy='TEST_ONLY',fixed_overtime_allowance=100000 where id=$1", [first.id]);
  await pool.query("insert into payroll.payroll_periods(id,period_start,period_end) values('p','2026-11-01','2026-12-01')");
  await pool.query("insert into payroll.payroll_calculations(id,payroll_period_id,employee_id,contract_id,regular_minutes,overtime_minutes,night_overtime_minutes,included_overtime_minutes,payable_overtime_minutes,regular_pay,additional_overtime_pay,total_calculated_pay,calculation_version,status,unresolved_reasons,input_snapshot) values('c','p','employee',$1,480,0,0,0,0,80000,NULL,NULL,1,'UNRESOLVED','[]','{\"original\":true}')", [first.id]);
  await pool.query("insert into payroll.payroll_line_items(id,payroll_calculation_id,duration_minutes,hourly_rate,multiplier,gross_amount,included_minutes,payable_minutes,additional_amount,basis_snapshot) values('line','c',480,10000,1,80000,0,480,0,'{}')");
  await pool.query("update payroll.payroll_calculations set status='FINALIZED',additional_overtime_pay=0,total_calculated_pay=80000 where id='c'");
  await pool.query("update payroll.payroll_periods set status='FINALIZED',finalized_at=now() where id='p'");
  const before = (await pool.query("select * from payroll.payroll_calculations where id='c'")).rows;
  const result = await save("contracts", { effectiveFrom: "2026-11-15" }, first.id);
  expect(result.affected).toEqual([{ id: "c", status: "FINALIZED", from: "2026-11-01", to: "2026-12-01" }]);
  expect((await pool.query("select * from payroll.payroll_calculations where id='c'")).rows).toEqual(before);
});
it("월 고정급여와 기준시간은 필수 양수이며 별도 시급 등록은 종료한다", async () => {
  for (const field of ["baseSalary", "standardHours"]) for (const value of [undefined, null, "", "0", "-1", "NaN"]) {
    await expect(save("contracts", { [field]: value })).rejects.toMatchObject({ status: 400 });
  }
  await expect(changeCompensation(db, admin, "employee", "hourly-rates", undefined, body)).rejects.toMatchObject({ status: 410 });
  expect((await getCompensation(db, admin, "employee")).contracts).toHaveLength(0);
});
