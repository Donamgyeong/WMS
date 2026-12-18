import { beforeEach, afterAll, expect, it } from "vitest";
import { testPool } from "../fixtures";
import { seedPayroll, addPayrollSource, payrollSettings, setEmployment } from "../payroll-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BETTER_AUTH_URL = "http://localhost:3002";
process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const { getDb } = await import("../../src/db");
const { runPayroll, readPayroll } = await import("../../src/modules/payroll/calculation-service");
const db = getDb();
const admin: Principal = { employeeId: "admin", userId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
beforeEach(async () => { await seedPayroll(pool); await pool.query("TRUNCATE holiday_calendars CASCADE"); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });

// 근로 정책 문서(docs/work-policy.md) 시나리오: 월 고정급여 3,000,000 · 기준시간 209 · 고정 연장 960분 → 기본 시급 3,000,000 ÷ 233.
// 2026-11-09(월)~11-12(목) 8시간, 11-13(금) 10시간(시드), 11-14(토) 8시간, 11-15(일) 8시간. 주 시작은 월요일.
async function scenario(settings: Record<string, unknown> = {}) {
  await setEmployment(pool, "2026-11-09", "2026-11-15");
  await pool.query("DELETE FROM payroll.compensation_contracts");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,base_salary,monthly_standard_hours,included_overtime_minutes,weekly_scheduled_minutes) VALUES('contract','employee','2020-01-01',3000000,209,960,2400)");
  await pool.query("UPDATE work_policies SET settings=$1::jsonb WHERE id='standard'", [JSON.stringify({ ...payrollSettings, holidayPremium: "0.5", holidayInclusion: "EXCLUDE", restWeekdays: [0, 6], ...settings })]);
  for (const d of ["09", "10", "11", "12"]) await addPayrollSource(pool, `w-${d}`, `2026-11-${d}`, `2026-11-${d}T18:00:00+09:00`);
  await addPayrollSource(pool, "w-sat", "2026-11-14", "2026-11-14T18:00:00+09:00");
  await addPayrollSource(pool, "w-sun", "2026-11-15", "2026-11-15T18:00:00+09:00");
}

it("평일 40시간을 채운 뒤 토요일 근무는 연장이고 일요일 근무는 휴일근로 가산을 받는다", async () => {
  await scenario();
  const r = await runPayroll(db, admin, "employee", "2026-11");
  expect(r.calculation.unresolvedReasons).toEqual([]);
  expect(r.calculation.status).toBe("CALCULATED");
  // 재직 7일 일할 3,000,000 × 7/30.
  expect(r.calculation.regularPay).toBe("700000");
  // 연장: 금요일 2시간(일 8시간 초과) + 토요일 8시간(주 40시간 초과). 일요일은 휴일근로이므로 연장이 아니다.
  expect(r.calculation.overtimeMinutes).toBe("600"); expect(r.calculation.includedOvertimeMinutes).toBe("600"); expect(r.calculation.payableOvertimeMinutes).toBe("0");
  // 일요일 8시간 휴일 가산 = 8 × (3,000,000 ÷ 233) × 0.5 = 51,502.15… → 51,502.
  expect(r.calculation.additionalOvertimePay).toBe("51502"); expect(r.calculation.totalCalculatedPay).toBe("751502");
  const data = await readPayroll(db, admin, "employee", "2026-11");
  const lines = data.lines.map(l => l.basisSnapshot as { sourceSessionId: string; isOvertime: boolean; isHolidayWork: boolean; durationMinutes: string });
  const sat = lines.filter(l => l.sourceSessionId === "w-sat"), sun = lines.filter(l => l.sourceSessionId === "w-sun");
  expect(sat.every(l => l.isOvertime && !l.isHolidayWork)).toBe(true); expect(sat.reduce((n, l) => n + Number(l.durationMinutes), 0)).toBe(480);
  expect(sun.every(l => l.isHolidayWork && !l.isOvertime)).toBe(true);
  expect(r.result?.minimumWage).toBeNull();
});

it("휴일 가산 비율이 비어 있으면 금액을 확정하지 않는다", async () => {
  await scenario({ holidayPremium: null });
  const noPremium = await runPayroll(db, admin, "employee", "2026-11");
  expect(noPremium.calculation.unresolvedReasons).toContain("HOLIDAY_PREMIUM_UNDECIDED"); expect(noPremium.calculation.totalCalculatedPay).toBeNull();
});
it("주 시작일이 비어 있으면 주 40시간 연장을 판정하지 못해 확정하지 않는다", async () => {
  await scenario({ weekStartsOn: null });
  const noWeek = await runPayroll(db, admin, "employee", "2026-11");
  expect(noWeek.calculation.unresolvedReasons).toContain("WEEKLY_OVERTIME_BASIS_UNAVAILABLE"); expect(noWeek.calculation.status).toBe("UNRESOLVED");
});

it("정기 주휴 요일을 비우면 일요일 근무도 휴일근로가 아니다", async () => {
  await scenario({ weeklyHolidayWeekdays: [] });
  const r = await runPayroll(db, admin, "employee", "2026-11");
  // 일요일은 평일 40시간 이후 근무이므로 연장 8시간이 더해진다(600 + 480).
  expect(r.calculation.overtimeMinutes).toBe("1080");
  expect(r.calculation.payableOvertimeMinutes).toBe("120");
});

it("계약 주 소정근로시간(파트타임)을 넘는 근무는 40시간 미만이어도 연장으로 계산한다", async () => {
  await scenario();
  // 주 24시간(1440분) 계약: 기준시간 125.4, 고정 연장 576분.
  await pool.query("UPDATE payroll.compensation_contracts SET monthly_standard_hours=125.4, included_overtime_minutes=576, weekly_scheduled_minutes=1440");
  const r = await runPayroll(db, admin, "employee", "2026-11");
  // 월~수 24시간을 채운 뒤 목(8h)·금(10h)·토(8h) 전부 연장, 일요일은 휴일근로.
  expect(r.calculation.overtimeMinutes).toBe("1560"); expect(r.calculation.includedOvertimeMinutes).toBe("576"); expect(r.calculation.payableOvertimeMinutes).toBe("984");
  expect(r.calculation.status).toBe("CALCULATED");
});
