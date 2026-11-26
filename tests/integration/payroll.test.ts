import { beforeEach, afterAll, expect, it } from "vitest";
import { testPool, initialPassword } from "../fixtures";
import { seedPayroll, addPayrollSource, payrollSettings } from "../payroll-fixtures";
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
beforeEach(async () => { await seedPayroll(pool); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
it("실제 원본으로 기본·포괄·고정수당 부족액과 상세 근거를 저장한다", async () => {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  expect(r.calculation.status).toBe("CALCULATED"); expect(r.calculation.regularPay).toBe("80000"); expect(r.calculation.overtimeMinutes).toBe("120"); expect(r.calculation.additionalOvertimePay).toBe("20000"); expect(r.calculation.totalCalculatedPay).toBe("110000");
  const data = await readPayroll(db, admin, "employee", "2026-11"); expect(data.lines).toHaveLength(3); expect(data.lines.every(l => (l.basisSnapshot as { sourceSessionId: string }).sourceSessionId === "wage-source")).toBe(true);
  expect((await pool.query("SELECT * FROM attendance_events")).rowCount).toBe(4);
});
it("휴게·근무시간 부족은 날짜별 경고로 보존하고 실제 근로시간으로 정산한다", async () => {
  await pool.query("TRUNCATE attendance_events CASCADE");
  await pool.query("UPDATE work_sessions SET clock_out_at='2026-11-13T15:00:00+09:00' WHERE id='wage-source'");
  await pool.query("INSERT INTO attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) VALUES ('short-in','employee','wage-source','CLOCK_IN','2026-11-13T09:00:00+09:00','PC','ACCEPTED','{}','short-in'),('short-out','employee','wage-source','CLOCK_OUT','2026-11-13T15:00:00+09:00','PC','ACCEPTED','{}','short-out')");
  const saved = await runPayroll(db, admin, "employee", "2026-11");
  expect(saved.calculation.status).toBe("CALCULATED");
  expect(saved.calculation.totalCalculatedPay).toBe("70000");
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
it("기존 계약의 빈 고정 연장수당은 원문을 보존하면서 0원으로 계산한다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET fixed_overtime_allowance=NULL WHERE id='contract'");
  const { calculation } = await runPayroll(db, admin, "employee", "2026-11");
  expect(calculation.fixedAllowancePay).toBe("0");
  expect(calculation.status).toBe("CALCULATED");
  expect(calculation.unresolvedReasons).not.toContain("FIXED_ALLOWANCE_MISSING");
  expect((await pool.query("SELECT fixed_overtime_allowance FROM payroll.compensation_contracts WHERE id='contract'")).rows[0].fixed_overtime_allowance).toBeNull();
});
it("동시 실행은 하나의 버전을 저장하고 시급 변경은 새 버전으로 보존한다", async () => {
  const results = await Promise.all([runPayroll(db, admin, "employee", "2026-11"), runPayroll(db, admin, "employee", "2026-11")]);
  expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
  await pool.query("UPDATE payroll.compensation_contracts SET hourly_rate=20000 WHERE id='contract'");
  const next = await runPayroll(db, admin, "employee", "2026-11"); expect(next.calculation.calculationVersion).toBe(2);
  const rows = (await pool.query("SELECT regular_pay FROM payroll.payroll_calculations ORDER BY calculation_version")).rows; expect(rows.map(r => r.regular_pay)).toEqual(["80000", "160000"]);
});
it("시급·계약 누락과 미정 정책은 NULL로 저장하고 확정을 차단한다", async () => {
  await pool.query("DELETE FROM payroll.compensation_contracts"); await pool.query("UPDATE work_policies SET settings='{}'");
  const r = await runPayroll(db, admin, "employee", "2026-11");
  expect(r.calculation.status).toBe("UNRESOLVED"); expect(r.calculation.regularPay).toBeNull(); expect(r.calculation.additionalOvertimePay).toBeNull(); expect(r.calculation.contractId).toBeNull();
  await expect(pool.query("UPDATE payroll.payroll_calculations SET status='FINALIZED' WHERE id=$1", [r.calculation.id])).rejects.toThrow();
});
it("월중 시급 변경을 해당 근로 날짜에 적용한다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET effective_to='2026-11-14' WHERE id='contract'");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,hourly_rate,effective_from) VALUES('contract2','employee',20000,'2026-11-14')");
  await addPayrollSource(pool, "second", "2026-11-14");
  const r = await runPayroll(db, admin, "employee", "2026-11"); expect(r.calculation.regularPay).toBe("240000"); expect(r.result?.lines.map(l => l.contractId)).toContain("contract2");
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
it("이관 계약에 시급 근거가 없으면 기본임금·총액을 미확정으로 둔다", async () => {
  await pool.query("UPDATE payroll.compensation_contracts SET hourly_rate=NULL WHERE id='contract'");
  const result = await runPayroll(db, admin, "employee", "2026-11");
  expect(result.calculation.unresolvedReasons).toContain("HOURLY_RATE_MISSING");
  expect(result.calculation.regularPay).toBeNull();
  expect(result.calculation.totalCalculatedPay).toBeNull();
  expect(result.result?.lines.every(l => l.contractId === "contract" && l.hourlyRate === null)).toBe(true);
});
it("월말 야간근무도 실제 근로일의 계약 시급을 사용한다", async () => {
  await pool.query("TRUNCATE work_sessions CASCADE");
  await pool.query("UPDATE payroll.compensation_contracts SET effective_to='2026-12-01' WHERE id='contract'");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,hourly_rate,fixed_overtime_allowance) VALUES('december-contract','employee','2026-12-01',20000,10000)");
  await addPayrollSource(pool, "month-end", "2026-11-30", "2026-12-01T02:00:00+09:00");
  const result = await runPayroll(db, admin, "employee", "2026-11");
  const nextDay = result.result!.lines.filter(l => l.startedAt >= new Date("2026-12-01T00:00:00+09:00"));
  expect(nextDay.length).toBeGreaterThan(0);
  expect(nextDay.every(l => l.contractId === "december-contract" && l.hourlyRate === "20000")).toBe(true);
  expect((result.calculation.inputSnapshot as { rates?: unknown }).rates).toBeUndefined();
});
