import { beforeEach, afterAll, expect, it } from "vitest";
import { testPool, initialPassword } from "../fixtures";
import { seedPayroll, addPayrollSource, payrollSettings, setEmployment } from "../payroll-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BETTER_AUTH_URL = "http://localhost:3002";
process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const { getDb } = await import("../../src/db");
const { runPayroll, readPayroll } = await import("../../src/modules/payroll/calculation-service");
const { getConfiguration, changeConfiguration } = await import("../../src/modules/admin-management/service");
const { payrollHttp } = await import("../../src/modules/payroll/calculation-http");
const { POST: authPost } = await import("../../src/app/api/auth/[...all]/route");
const db = getDb();
const admin: Principal = { employeeId: "admin", userId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
beforeEach(async () => { await seedPayroll(pool); await pool.query("TRUNCATE holiday_calendars CASCADE"); });
afterAll(async () => { await pool.query("TRUNCATE holiday_calendars CASCADE"); await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
it("실제 원본으로 기본급·포함 연장·추가 지급과 상세 근거를 저장한다", async () => {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  expect(r.calculation.status).toBe("CALCULATED"); expect(r.calculation.regularPay).toBe("100000"); expect(r.calculation.overtimeMinutes).toBe("120"); expect(r.calculation.includedOvertimeMinutes).toBe("120"); expect(r.calculation.payableOvertimeMinutes).toBe("0"); expect(r.calculation.additionalOvertimePay).toBe("0"); expect(r.calculation.totalCalculatedPay).toBe("100000");
  const data = await readPayroll(db, admin, "employee", "2026-11"); expect(data.lines).toHaveLength(3); expect(data.lines.every(l => (l.basisSnapshot as { sourceSessionId: string }).sourceSessionId === "wage-source")).toBe(true);
  expect((await pool.query("SELECT * FROM attendance_events")).rowCount).toBe(4);
});
it("휴게·근무시간 부족은 날짜별 경고로 보존하고 실제 근로시간으로 정산한다", async () => {
  await pool.query("TRUNCATE attendance_events CASCADE");
  await pool.query("UPDATE work_sessions SET clock_out_at='2026-11-13T15:00:00+09:00' WHERE id='wage-source'");
  await pool.query("INSERT INTO attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) VALUES ('short-in','employee','wage-source','CLOCK_IN','2026-11-13T09:00:00+09:00','PC','ACCEPTED','{}','short-in'),('short-out','employee','wage-source','CLOCK_OUT','2026-11-13T15:00:00+09:00','PC','ACCEPTED','{}','short-out')");
  const saved = await runPayroll(db, admin, "employee", "2026-11");
  expect(saved.calculation.status).toBe("CALCULATED");
  expect(saved.calculation.totalCalculatedPay).toBe("100000");
  expect(saved.calculation.unresolvedReasons).toEqual([]);
  expect(saved.result?.warnings).toEqual([
    { code: "BREAK_REQUIREMENT_UNMET", workDate: "2026-11-13", actualMinutes: 0, requiredMinutes: 60 },
    { code: "WORK_REQUIREMENT_UNMET", workDate: "2026-11-13", actualMinutes: 360, requiredMinutes: 480 },
  ]);
  const read = await readPayroll(db, admin, "employee", "2026-11");
  expect((read.calculation?.inputSnapshot as { result: { warnings: unknown[] } } | undefined)?.result.warnings).toEqual(saved.result?.warnings);
  const { readFinalization, finalizePeriod } = await import("../../src/modules/settlement/service");
  const preview = await readFinalization(db, admin, "2026-11");
  await finalizePeriod(db, admin, preview.period!.id, { revision: preview.revision, calculationIds: preview.targets.map(t => t.calculationId) });
  expect((await pool.query("SELECT status FROM payroll.payroll_calculations WHERE id=$1", [saved.calculation.id])).rows[0].status).toBe("FINALIZED");
});
it("확정 정산을 그대로 유지하며 적용된 정책을 수정하고 삭제한다", async () => {
  await runPayroll(db, admin, "employee", "2026-11");
  const { readFinalization, finalizePeriod } = await import("../../src/modules/settlement/service");
  const preview = await readFinalization(db, admin, "2026-11");
  const periodId = preview.period!.id;
  await finalizePeriod(db, admin, periodId, { revision: preview.revision, calculationIds: preview.targets.map(t => t.calculationId) });
  const finalized = async () => ({
    payroll: await readPayroll(db, admin, "employee", "2026-11"),
    snapshot: (await pool.query("select * from payroll.payroll_finalizations where payroll_period_id=$1 order by id", [periodId])).rows,
  });
  const before = await finalized();
  expect(before.payroll.calculation?.status).toBe("FINALIZED");
  expect(before.snapshot).not.toHaveLength(0);
  const change = async (body: Record<string, unknown>) =>
    changeConfiguration(db, admin, { revision: (await getConfiguration(db, admin)).revision, ...body });
  const body = { action: "policy.update", id: "standard", reason: "기본 근무시간 정정", dailyWorkMinutes: 420 };
  const review = await change({ ...body, preview: true });
  if (!("preview" in review)) throw new Error("정책 수정 영향 검토 결과가 없습니다.");
  const updated = await change({ ...body, review: review.preview.revision });
  const data = await getConfiguration(db, admin);
  expect(data.policies.find(p => p.id === "standard")).toMatchObject({ archivedAt: expect.any(Date), dailyWorkMinutes: 480 });
  expect(data.policies.find(p => p.id === updated.id)).toMatchObject({ version: 2, archivedAt: null, dailyWorkMinutes: 420 });
  expect((await pool.query("select work_policy_id from work_sessions where id='wage-source'")).rows).toEqual([{ work_policy_id: "standard" }]);
  expect(await finalized()).toEqual(before);
  await change({ action: "policy.delete", id: updated.id });
  expect(await finalized()).toEqual(before);
});
it("종전 고정 연장수당 값은 보존하고 기본급 계산에는 사용하지 않는다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET fixed_overtime_allowance=NULL WHERE id='contract'");
  const { calculation } = await runPayroll(db, admin, "employee", "2026-11");
  expect(calculation.fixedAllowancePay).toBe("0");
  expect(calculation.status).toBe("CALCULATED");
  expect(calculation.unresolvedReasons).not.toContain("FIXED_ALLOWANCE_MISSING");
  expect((await pool.query("SELECT fixed_overtime_allowance FROM payroll.compensation_contracts WHERE id='contract'")).rows[0].fixed_overtime_allowance).toBeNull();
});
it("동시 실행은 하나의 버전을 저장하고 기본급 변경은 새 버전으로 보존한다", async () => {
  const results = await Promise.all([runPayroll(db, admin, "employee", "2026-11"), runPayroll(db, admin, "employee", "2026-11")]);
  expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=6000000 WHERE id='contract'");
  const next = await runPayroll(db, admin, "employee", "2026-11"); expect(next.calculation.calculationVersion).toBe(2);
  const rows = (await pool.query("SELECT regular_pay FROM payroll.payroll_calculations ORDER BY calculation_version")).rows; expect(rows.map(r => r.regular_pay)).toEqual(["100000", "200000"]);
});
it("시급·계약 누락과 미정 정책은 NULL로 저장하고 확정을 차단한다", async () => {
  await pool.query("DELETE FROM payroll.compensation_contracts"); await pool.query("UPDATE work_policies SET settings='{}'");
  const r = await runPayroll(db, admin, "employee", "2026-11");
  expect(r.calculation.status).toBe("UNRESOLVED"); expect(r.calculation.regularPay).toBeNull(); expect(r.calculation.additionalOvertimePay).toBeNull(); expect(r.calculation.contractId).toBeNull();
  await expect(pool.query("UPDATE payroll.payroll_calculations SET status='FINALIZED' WHERE id=$1", [r.calculation.id])).rejects.toThrow();
});
it("재직 기간의 기본급을 일할하고 결근과 무급휴가를 구분해 공제한다", async () => {
  // 11/12(목) 결근, 11/13(금) 근무, 11/14~15 주말, 11/16(월) 결근 → 5일 중 3일 지급.
  await setEmployment(pool, "2026-11-12", "2026-11-16");
  const absent = await runPayroll(db, admin, "employee", "2026-11");
  expect(absent.calculation.regularPay).toBe("300000"); expect(absent.result?.proration).toMatchObject({ monthDays: 30, coveredDays: 5, payableDays: 3, absentDates: ["2026-11-12", "2026-11-16"], unpaidLeaveDates: [] });
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('unpaid','employee','UNPAID_LEAVE','2026-11-12T00:00:00+09:00','2026-11-13T00:00:00+09:00','APPROVED')");
  const unpaid = await runPayroll(db, admin, "employee", "2026-11");
  expect(unpaid.calculation.regularPay).toBe("300000"); expect(unpaid.result?.proration).toMatchObject({ absentDates: ["2026-11-16"], unpaidLeaveDates: ["2026-11-12"] });
});
it("입사 전 계약 구간과 재직 종료 이후는 기본급에 포함하지 않는다", async () => {
  await setEmployment(pool, "2026-11-13", null);
  await pool.query("UPDATE payroll.compensation_contracts SET effective_from='2026-11-20' WHERE id='contract'");
  const r = await runPayroll(db, admin, "employee", "2026-11");
  // 계약은 11/20부터이므로 11/13 근무일은 계약 구간 밖이다.
  expect(r.result?.proration).toMatchObject({ coveredDays: 11 }); expect(r.calculation.status).toBe("CALCULATED");
});
it("반차 기준·휴게 설정을 근로 계산에 실제로 적용한다", async () => {
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, halfDayBreakMinutes: 0, halfDayOvertime: "AFTER_FOUR_HOURS" })]);
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('half','employee','HALF_DAY','2026-11-13T09:00:00+09:00','2026-11-13T13:00:00+09:00','APPROVED')");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.regularMinutes).toBe("240"); expect(r.calculation.overtimeMinutes).toBe("360"); expect(r.calculation.status).toBe("CALCULATED");
});
it("반반차는 실근로 6시간 기준으로 연장을 계산하고 시간대 없이는 저장되지 않는다", async () => {
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, quarterDayOvertime: "AFTER_SIX_HOURS" })]);
  await expect(pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('q0','employee','QUARTER_DAY','2026-11-13T09:00:00+09:00','2026-11-13T11:00:00+09:00','APPROVED')")).rejects.toThrow("leave_part_required");
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,leave_part,start_at,end_at,approved_status) VALUES('q1','employee','QUARTER_DAY','AM','2026-11-13T09:00:00+09:00','2026-11-13T11:00:00+09:00','APPROVED')");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.regularMinutes).toBe("360"); expect(r.calculation.overtimeMinutes).toBe("240");
});
it("반반차 연장 기준이 미정이면 확정하지 않고 사유를 남긴다", async () => {
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, quarterDayOvertime: "UNDECIDED" })]);
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,leave_part,start_at,end_at,approved_status) VALUES('q2','employee','QUARTER_DAY','PM','2026-11-13T15:00:00+09:00','2026-11-13T17:00:00+09:00','APPROVED')");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.status).not.toBe("CALCULATED"); expect(JSON.stringify(r.calculation.unresolvedReasons)).toContain("QUARTER_DAY_OVERTIME");
});
it("계약 변경은 한도를 두 번 배정하지 않고 미확정으로 보존한다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET effective_to='2026-11-15' WHERE id='contract'");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,hourly_rate,fixed_overtime_allowance) VALUES('contract2','employee','2026-11-15',20000,20000)");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.unresolvedReasons).toContain("MONTH_CONTRACT_CHANGE_REVIEW_REQUIRED"); expect(r.calculation.totalCalculatedPay).toBeNull();
});
it("열린 근무는 저장을 롤백하고 확정 정산은 재계산하지 않는다", async () => {
  await pool.query("UPDATE work_sessions SET clock_out_at=NULL WHERE id='wage-source'");
  await expect(runPayroll(db, admin, "employee", "2026-11")).rejects.toMatchObject({ status: 409 }); expect((await pool.query("SELECT * FROM payroll.payroll_periods")).rowCount).toBe(0);
});
it("등록 정책·기간·배정을 새 버전으로 보존하며 잘못된 정책은 거절한다", async () => {
  const from = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const before = await getConfiguration(db, admin);
  const result = await changeConfiguration(db, admin, { action: "policy.create", name: "기본", effectiveFrom: from, settings: { ...payrollSettings, allocation: "NIGHT_FIRST", halfDayBreakMinutes: "0", holidayMultiplier: "1.5" }, revision: before.revision });
  const after = await getConfiguration(db, admin); const policy = after.policies.find(p => p.id === result.id)!;
  expect(policy.settings.allocation).toBe("NIGHT_FIRST"); expect(policy.halfDayBreakMinutes).toBe(0); expect(policy.holidayMultiplier).toBe("1.5"); expect(after.policies.find(p => p.id === "standard")?.effectiveTo).toBe(from); expect(after.assignments.some(a => a.workPolicyId === result.id)).toBe(true);
  await expect(changeConfiguration(db, admin, { action: "policy.create", name: "invalid", effectiveFrom: from, settings: { rounding: "FAKE" }, revision: after.revision })).rejects.toMatchObject({ status: 400 });
});
it("직원·부서장 접근 및 API 출처·JSON·입력 우회를 차단한다", async () => {
  for (const role of ["EMPLOYEE", "MANAGER"] as const) {
    await expect(runPayroll(db, { ...admin, roles: [role] }, "employee", "2026-11")).rejects.toMatchObject({ status: 403 });
    await expect(readPayroll(db, { ...admin, roles: [role] }, "employee", "2026-11")).rejects.toMatchObject({ status: 403 });
  }
  const url = "http://localhost:3002/api/admin/payroll/calculations";
  expect((await payrollHttp(new Request(`${url}?employeeId=employee&month=2026-11`))).status).toBe(401);
  const auth = await authPost(new Request("http://localhost:3002/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3002" }, body: JSON.stringify({ email: "admin@example.com", password: initialPassword }) }));
  const cookie = auth.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  const headers = { Cookie: cookie, Origin: "http://localhost:3002", "Content-Type": "application/json" };
  expect((await payrollHttp(new Request(url, { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body: "{}" }))).status).toBe(403);
  expect((await payrollHttp(new Request(url, { method: "POST", headers, body: "{" }))).status).toBe(400);
  expect((await payrollHttp(new Request(url, { method: "POST", headers, body: JSON.stringify({ employeeId: "employee", month: "2026-13" }) }))).status).toBe(400);
  const response = await payrollHttp(new Request(url, { method: "POST", headers, body: JSON.stringify({ employeeId: "employee", month: "2026-11" }) })); expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
});
it("월 경계의 실제 시각 귀속과 출근일 귀속을 구분한다", async () => {
  await pool.query("TRUNCATE work_sessions CASCADE");
  await addPayrollSource(pool, "cross", "2026-10-31", "2026-11-01T02:00:00+09:00");
  await pool.query("INSERT INTO work_schedules(id,employee_id,work_date,day_type,is_work_scheduled) VALUES('nov1','employee','2026-11-01','WORKDAY',true)");
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, monthAttribution: "ACTUAL_TIME" })]);
  const actual = await runPayroll(db, admin, "employee", "2026-11"); expect(actual.result?.actualWorkMinutes).toBe("120"); expect(actual.calculation.nightOvertimeMinutes).toBe("120");
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify(payrollSettings)]);
  const workDate = await runPayroll(db, admin, "employee", "2026-11"); expect(workDate.result?.actualWorkMinutes).toBe("0"); expect(workDate.calculation.unresolvedReasons).toContain("NO_WORK_RECORDS");
});
it("선택한 반차 정책을 알 수 없는 휴가 유형에 적용하지 않는다", async () => {
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, halfDayBreakMinutes: 0, halfDayOvertime: "AFTER_FOUR_HOURS" })]);
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('unknown','employee','EXTERNAL_UNKNOWN','2026-11-13T09:00:00+09:00','2026-11-13T13:00:00+09:00','APPROVED')");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.overtimeMinutes).toBeNull(); expect(r.calculation.unresolvedReasons).toContain("HALF_DAY_OVERTIME");
});
it("새 설정 경로에서도 확정 스냅샷과 원본 금액은 변경하지 못한다", async () => {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  await pool.query("UPDATE payroll.payroll_calculations SET status='FINALIZED' WHERE id=$1", [r.calculation.id]);
  await pool.query("UPDATE payroll.payroll_periods SET status='FINALIZED',finalized_at=now() WHERE id=$1", [r.calculation.payrollPeriodId]);
  await expect(runPayroll(db, admin, "employee", "2026-11")).rejects.toMatchObject({ status: 409 });
  await expect(pool.query("UPDATE payroll.payroll_calculations SET regular_pay=0 WHERE id=$1", [r.calculation.id])).rejects.toThrow(/immutable/);
});
it("960분을 1밀리초 넘겨도 NUMERIC 배정 합계 제약을 충족한다", async () => {
  await pool.query("TRUNCATE work_sessions CASCADE");
  await pool.query("TRUNCATE work_schedules");
  await addPayrollSource(pool, "fractional", "2026-11-13", "2026-11-14T10:00:00.001+09:00");
  await pool.query("INSERT INTO work_schedules(id,employee_id,work_date,day_type,is_work_scheduled) VALUES('next','employee','2026-11-14','WORKDAY',true)");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.status).toBe("CALCULATED"); expect(r.calculation.includedOvertimeMinutes).toBe("960"); expect(Number(r.calculation.payableOvertimeMinutes)).toBeGreaterThan(0);
});
it("기본급이 없는 계약은 기본임금·총액을 미확정으로 둔다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=NULL WHERE id='contract'");
  const result = await runPayroll(db, admin, "employee", "2026-11");
  expect(result.calculation.unresolvedReasons).toContain("BASE_SALARY_MISSING");
  expect(result.calculation.regularPay).toBeNull();
  expect(result.calculation.totalCalculatedPay).toBeNull();
});
it("포함 연장시간을 넘은 야간 연장은 연장 시급에 야간 추가 가산을 더해 추가 지급한다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET included_overtime_minutes=60 WHERE id='contract'");
  await pool.query("TRUNCATE work_sessions CASCADE"); await pool.query("TRUNCATE work_schedules");
  await addPayrollSource(pool, "night", "2026-11-13", "2026-11-14T02:00:00+09:00");
  const r = await runPayroll(db, admin, "employee", "2026-11");
  // 09~02시 중 휴게 1시간 제외 16시간 근로 → 연장 8시간(17:00~02:00 중 휴게 제외), 야간(22시 이후) 4시간.
  expect(r.calculation.status).toBe("CALCULATED"); expect(r.calculation.nightOvertimeMinutes).toBe("240"); expect(r.calculation.overtimeMinutes).toBe("480"); expect(r.calculation.includedOvertimeMinutes).toBe("60");
  expect(r.calculation.payableOvertimeMinutes).toBe("420"); expect(r.calculation.additionalOvertimePay).not.toBeNull();
  // 연장 시급 15000, 야간 추가 = 15000÷1.5×0.5 = 5000. 포함 60분은 일반 연장부터(근로 발생 순서) 차감.
  expect(r.calculation.additionalOvertimePay).toBe(String(7 * 15000 + 4 * 5000));
});
it("월말 야간근무는 출근일 월에 귀속해 같은 월 계약으로 계산한다", async () => {
  await pool.query("TRUNCATE work_sessions CASCADE");
  await pool.query("TRUNCATE work_schedules"); await setEmployment(pool, "2026-11-30", null);
  await pool.query("UPDATE payroll.compensation_contracts SET effective_to='2026-12-01' WHERE id='contract'");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,base_salary,overtime_hourly_rate) VALUES('december-contract','employee','2026-12-01',4000000,20000)");
  await addPayrollSource(pool, "month-end", "2026-11-30", "2026-12-01T02:00:00+09:00");
  const result = await runPayroll(db, admin, "employee", "2026-11");
  expect(result.calculation.contractId).toBe("contract"); expect(result.calculation.regularPay).toBe("100000"); expect(result.calculation.nightOvertimeMinutes).toBe("240");
  expect((result.calculation.inputSnapshot as { rates?: unknown }).rates).toBeUndefined();
});
it("공휴일 근무는 정책의 휴일 가산 비율로 추가 지급하며 비율이 미정이면 보류한다", async () => {
  await pool.query("INSERT INTO holiday_calendars(id,name,timezone) VALUES('common-holidays','공통 휴일 캘린더','Asia/Seoul') ON CONFLICT DO NOTHING");
  await pool.query("INSERT INTO holidays(id,calendar_id,holiday_date,name,holiday_type,source) VALUES('h1','common-holidays','2026-11-13','임시 공휴일','COMPANY','MANUAL')");
  const withPolicy = (extra: Record<string, unknown>) => pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify({ ...payrollSettings, holidayInclusion: "EXCLUDE", ...extra })]);
  await withPolicy({});
  const undecided = await runPayroll(db, admin, "employee", "2026-11");
  expect(undecided.calculation.unresolvedReasons).toContain("HOLIDAY_PREMIUM_UNDECIDED"); expect(undecided.calculation.totalCalculatedPay).toBeNull(); expect(undecided.calculation.additionalOvertimePay).toBeNull();
  await withPolicy({ holidayPremium: "0.5" });
  const half = await runPayroll(db, admin, "employee", "2026-11");
  expect(half.calculation.status).toBe("CALCULATED"); expect(half.calculation.unresolvedReasons).toEqual([]);
  expect(half.result?.lines.every(l => (l as { isHolidayWork: boolean }).isHolidayWork)).toBe(true);
  expect(Number(half.calculation.additionalOvertimePay)).toBeGreaterThan(0);
  await withPolicy({ holidayPremium: "1" });
  const full = await runPayroll(db, admin, "employee", "2026-11");
  // 가산 비율을 두 배로 하면 휴일 가산 구간의 추가 지급액도 두 배다(연장 시급 부분은 동일).
  expect(Number(full.calculation.additionalOvertimePay)).toBeGreaterThan(Number(half.calculation.additionalOvertimePay));
  // 휴일 가산이 포함된 계산도 확정 규칙(구간 시간 배분·정확한 금액 근거)을 충족한다.
  const { readFinalization, finalizePeriod } = await import("../../src/modules/settlement/service");
  const preview = await readFinalization(db, admin, "2026-11");
  await finalizePeriod(db, admin, preview.period!.id, { revision: preview.revision, calculationIds: preview.targets.map(x => x.calculationId) });
  expect((await pool.query("SELECT status FROM payroll.payroll_calculations WHERE id=$1", [full.calculation.id])).rows[0].status).toBe("FINALIZED");
});
it("주 의무 근로시간 정책: 평일에 채우면 토요일 무기록은 공제하지 않고 부족한 주는 시간 비례로 공제한다", async () => {
  const set = (extra: Record<string, unknown>) => pool.query("UPDATE work_policies SET settings=$1::jsonb WHERE id='standard'", [JSON.stringify({ ...payrollSettings, restWeekdays: [0], ...extra })]);
  await setEmployment(pool, "2020-01-01", null);
  // 11/2(월)~11/6(금) 8시간씩. 11/13에는 시드의 10시간 근무가 있다.
  for (const d of ["02", "03", "04", "05", "06"]) await addPayrollSource(pool, `week-${d}`, `2026-11-${d}`, `2026-11-${d}T18:00:00+09:00`);
  await set({ weeklyRequiredMinutes: 2400, weekStartsOn: 1 });
  const r = await runPayroll(db, admin, "employee", "2026-11");
  const weekly = (r.result?.proration as { weekly?: { weeks: { weekStart: string; requiredMinutes: number; creditedMinutes: number; shortfallMinutes: number }[] } }).weekly!;
  const w = (start: string) => weekly.weeks.find(x => x.weekStart === start)!;
  expect(r.result?.proration?.absentDates).toEqual([]);
  expect(w("2026-11-02")).toMatchObject({ requiredMinutes: 2400, creditedMinutes: 2400, shortfallMinutes: 0 });
  // 11/9~11/15 주: 금요일(11/13) 하루만 근무했으므로 일 기본시간 상한 480분만 인정한다.
  expect(w("2026-11-09")).toMatchObject({ creditedMinutes: 480, shortfallMinutes: 1920 });
  // 지급액: 30일 기준 하루 100,000원 → 부족 시간만큼 시간 비례 공제.
  const totalShort = weekly.weeks.reduce((n, x) => n + x.shortfallMinutes, 0);
  expect(r.calculation.regularPay).toBe(String(Math.max(0, Math.round(3_000_000 - 100_000 * totalShort / 480))));
  // 주 시작일 정책이 비어 있으면 종전 결근 규칙으로 되돌리고 미확정으로 표시한다.
  await set({ weeklyRequiredMinutes: 2400, weekStartsOn: null });
  const undecided = await runPayroll(db, admin, "employee", "2026-11");
  expect(undecided.calculation.unresolvedReasons).toContain("WEEK_START_UNDECIDED");
  expect((undecided.result?.proration as { weekly?: unknown }).weekly).toBeUndefined();
});
