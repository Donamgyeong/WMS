import { beforeEach, afterAll, expect, it } from "vitest";
import { testPool, initialPassword } from "../fixtures";
import { seedPayroll, payrollSettings } from "../payroll-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BETTER_AUTH_URL = "http://localhost:3002";
process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const { getDb } = await import("../../src/db");
const { runPayroll } = await import("../../src/modules/payroll/calculation-service");
const { readFinalization, finalizePeriod, readAdjustments, createReview, recordAdjustment, reverseAdjustment } = await import("../../src/modules/settlement/service");
const { settlementHttp } = await import("../../src/modules/settlement/http");
const { POST: authPost } = await import("../../src/app/api/auth/[...all]/route");
const db = getDb();
const admin: Principal = { employeeId: "admin", userId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
beforeEach(async () => { await seedPayroll(pool); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
async function finalize() {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  const v = await readFinalization(db, admin, "2026-11");
  const body = { revision: v.revision, calculationIds: v.targets.map(t => t.calculationId) };
  const f = await finalizePeriod(db, admin, v.period!.id, body);
  return { id: r.calculation.id, periodId: v.period!.id, body, f };
}
// 재직 1일 기준 일할이므로 월 기본급의 1/30이 기본임금이다.
async function reviewAt(monthlySalary: number, id: string) {
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=$1 WHERE id='contract'", [monthlySalary]);
  return createReview(db, admin, id);
}
const record = (id: string, r: Awaited<ReturnType<typeof createReview>>, key: string) => recordAdjustment(db, admin, id, { reviewId: r.id, reason: "계약 기본급 변경 근거 반영", revision: r.adjustmentRevision, requestKey: key });
it("과거 미확정 버전을 보존하고 최신 대상만 확정하며 재요청은 멱등이다", async () => {
  await pool.query("UPDATE work_policies SET settings='{}'");
  const old = await runPayroll(db, admin, "employee", "2026-11");
  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify(payrollSettings)]);
  const f = await finalize();
  expect((await pool.query("SELECT status FROM payroll.payroll_calculations WHERE id=$1", [old.calculation.id])).rows[0].status).toBe("UNRESOLVED");
  expect((await finalizePeriod(db, admin, f.periodId, f.body)).replayed).toBe(true);
  expect((await pool.query("SELECT * FROM payroll.payroll_finalizations")).rowCount).toBe(1);
  await expect(runPayroll(db, admin, "employee", "2026-11")).rejects.toMatchObject({ status: 409 });
});
it("기존에 계산된 미확정 관리자 건이 있어도 일반 직원 정산은 확정된다", async () => {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  await pool.query(`INSERT INTO payroll.payroll_calculations(id,payroll_period_id,employee_id,calculation_version,unresolved_reasons,input_snapshot) VALUES ('admin-calc',$1,'admin',1,'["HOURLY_RATE_MISSING"]','{}')`, [r.calculation.payrollPeriodId]);
  const v = await readFinalization(db, admin, "2026-11");
  expect(v.blockers).toEqual([]);
  expect(v.targets.map(t => t.employeeId)).toEqual(["employee"]);
  await finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: v.targets.map(t => t.calculationId) });
  expect((await pool.query("SELECT status FROM payroll.payroll_calculations WHERE id='admin-calc'")).rows[0].status).toBe("UNRESOLVED");
});
it("미확정·저장 합계 변조·입력 변경·대상 누락을 확정하지 않는다", async () => {
  await runPayroll(db, admin, "employee", "2026-11");
  let v = await readFinalization(db, admin, "2026-11");
  await expect(finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: ["absent"] })).rejects.toMatchObject({ status: 409 });
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=3300000");
  await expect(finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: v.targets.map(t => t.calculationId) })).rejects.toMatchObject({ status: 409 });
  await runPayroll(db, admin, "employee", "2026-11");
  await pool.query("UPDATE payroll.payroll_calculations SET regular_pay=regular_pay+1,total_calculated_pay=total_calculated_pay+1 WHERE calculation_version=2");
  v = await readFinalization(db, admin, "2026-11");
  await expect(finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: v.targets.map(t => t.calculationId) })).rejects.toMatchObject({ status: 409 });
  expect((await pool.query("SELECT * FROM payroll.payroll_finalizations")).rowCount).toBe(0);
});
it("추가·감액·취소·재정정이 원정산을 보존하고 누적 차액만 기록한다", async () => {
  const { id } = await finalize();
  const before = (await pool.query("SELECT * FROM payroll.payroll_calculations WHERE id=$1", [id])).rows[0];
  const r = await reviewAt(6000000, id); expect(r.difference).toBe("100000");
  const a = await record(id, r, "first");
  expect((await record(id, r, "first")).id).toBe(a.id);
  expect((await createReview(db, admin, id)).difference).toBe("0");
  const negative = await reviewAt(1500000, id); expect(negative.difference).toBe("-150000");
  const b = await record(id, negative, "second");
  let view = await readAdjustments(db, admin, id); expect(view.appliedTotal).toBe("50000");
  const reversalBody = { reason: "근거 재검토", revision: view.revision, requestKey: "reverse" };
  const reversal = await reverseAdjustment(db, admin, b.id, reversalBody); expect(reversal.amount).toBe("150000");
  expect((await reverseAdjustment(db, admin, b.id, reversalBody)).id).toBe(reversal.id);
  view = await readAdjustments(db, admin, id); expect(view.appliedTotal).toBe("200000");
  await expect(reverseAdjustment(db, admin, b.id, { ...reversalBody, revision: view.revision, requestKey: "another" })).rejects.toMatchObject({ status: 409 });
  const again = await createReview(db, admin, id); expect(again.difference).toBe("-150000");
  await record(id, again, "third");
  expect((await readAdjustments(db, admin, id)).appliedTotal).toBe("50000");
  expect((await pool.query("SELECT * FROM payroll.payroll_calculations WHERE id=$1", [id])).rows[0]).toEqual(before);
  expect((await pool.query("SELECT * FROM payroll.audit_logs WHERE action IN ('settlement.adjust','settlement.reverse')")).rowCount).toBe(4);
  await expect(pool.query("UPDATE payroll.payroll_adjustments SET amount=1 WHERE id=$1", [a.id])).rejects.toThrow(/immutable|append-only/);
  await expect(pool.query("DELETE FROM payroll.payroll_adjustment_reviews WHERE id=$1", [r.id])).rejects.toThrow(/immutable|append-only/);
  await expect(pool.query("UPDATE payroll.payroll_line_items SET gross_amount=1 WHERE payroll_calculation_id=$1", [id])).rejects.toThrow(/immutable|append-only/);
});
it("동시 등록과 오래된 검토·입력 변경·0원·미확정을 차단한다", async () => {
  const { id } = await finalize();
  const zero = await createReview(db, admin, id);
  await expect(record(id, zero, "zero")).rejects.toMatchObject({ status: 409 });
  const stale = await reviewAt(6000000, id);
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=4500000");
  await expect(record(id, stale, "stale")).rejects.toMatchObject({ status: 409 });
  const r = await createReview(db, admin, id);
  const results = await Promise.allSettled([record(id, r, "race1"), record(id, r, "race2")]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect((await pool.query("SELECT * FROM payroll.payroll_adjustments")).rowCount).toBe(1);
  await expect(record(id, r, "race1").then(() => recordAdjustment(db, admin, id, { reviewId: r.id, reason: "다른 내용", revision: r.adjustmentRevision, requestKey: "race1" }))).rejects.toBeDefined();
  await pool.query("UPDATE work_policies SET settings='{}'");
  const unresolved = await createReview(db, admin, id); expect(unresolved.difference).toBeNull(); expect(unresolved.comparisonAmount).toBeNull();
  await expect(record(id, unresolved, "unresolved")).rejects.toMatchObject({ status: 409 });
});
it("감사 실패는 정정 등록을 롤백하고 레거시 이력은 원문 보존 후 보류한다", async () => {
  const { id } = await finalize();
  const r = await reviewAt(6000000, id);
  // A trigger scoped to this test fails the audit insert after the adjustment insert.
  await pool.query("CREATE FUNCTION test_reject_settlement_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='settlement.adjust' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$");
  await pool.query("CREATE TRIGGER test_audit_failure BEFORE INSERT ON payroll.audit_logs FOR EACH ROW EXECUTE FUNCTION test_reject_settlement_audit()");
  try { await expect(record(id, r, "rollback")).rejects.toThrow(); }
  finally { await pool.query("DROP TRIGGER test_audit_failure ON payroll.audit_logs"); await pool.query("DROP FUNCTION test_reject_settlement_audit()"); }
  expect((await pool.query("SELECT * FROM payroll.payroll_adjustments")).rowCount).toBe(0);
  await pool.query("INSERT INTO payroll.payroll_adjustments(id,payroll_calculation_id,amount,reason,created_by) VALUES('legacy',$1,100,'원문','admin')", [id]);
  expect((await readAdjustments(db, admin, id)).legacy).toBe(true);
  await expect(createReview(db, admin, id)).rejects.toMatchObject({ status: 409 });
});
it("승인된 근태 정정의 차액을 비교하고 확정 원본 이벤트를 보존한다", async () => {
  await pool.query("UPDATE work_policies SET settings=settings || '{\"correctionApproval\":\"NOT_REQUIRED\"}'::jsonb");
  // 포함 연장 60분: 원계산 연장 120분 중 60분이 추가 지급(15,000원)이고 정정 후에는 포함 시간 안이 된다.
  await pool.query("UPDATE payroll.compensation_contracts SET included_overtime_minutes=60 WHERE id='contract'");
  const { id } = await finalize();
  const { submitCorrection, correctionInbox } = await import("../../src/modules/attendance/correction-service");
  const employee: Principal = { ...admin, employeeId: "employee", userId: "employee", roles: ["EMPLOYEE"] };
  await submitCorrection(employee, { sessionId: "wage-source", requestId: "settlement-correction", reason: "퇴근 시각 정정", changes: [{ operation: "UPDATE", eventId: "wage-source-3", eventType: "CLOCK_OUT", occurredAt: "2026-11-13T19:00:00+09:00" }] });
  const inbox = await correctionInbox(admin, "admin"); expect(inbox.requests[0].workDate).toBe("2026-11-13");
  const review = await createReview(db, admin, id);
  expect(review.comparisonAmount).toBe("100000"); expect(review.difference).toBe("-15000");
  await record(id, review, "approved-correction");
  expect((await pool.query("SELECT occurred_at FROM attendance_events WHERE id='wage-source-3'")).rows[0].occurred_at.toISOString()).toBe("2026-11-13T11:00:00.000Z");
  expect((await pool.query("SELECT total_calculated_pay FROM payroll.payroll_calculations WHERE id=$1", [id])).rows[0].total_calculated_pay).toBe("115000");
});
it("조회에 없는 직원의 계산 누락도 월 확정에서 차단한다", async () => {
  await pool.query("update employees set hired_at='2020-01-01' where id='manager'");
  const first = await runPayroll(db, admin, "employee", "2026-11");
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,base_salary,overtime_hourly_rate) VALUES('m-contract','manager','2020-01-01',3000000,15000)");
  await pool.query("INSERT INTO work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) SELECT 'm-source','manager',work_date,clock_in_at,clock_out_at,1,work_policy_id,input_snapshot,status FROM work_sessions WHERE id='wage-source'");
  await pool.query("INSERT INTO attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) SELECT 'm-'||id,'manager','m-source',event_type,occurred_at,source,verification_status,verification_evidence,'m-'||id FROM attendance_events WHERE work_session_id='wage-source'");
  await runPayroll(db, admin, "manager", "2026-11");
  const v = await readFinalization(db, admin, "2026-11"); expect(v.targets).toHaveLength(2);
  await expect(finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: [first.calculation.id] })).rejects.toMatchObject({ status: 409 });
  await finalizePeriod(db, admin, v.period!.id, { revision: v.revision, calculationIds: v.targets.map(t => t.calculationId) });
  expect((await pool.query("SELECT targets FROM payroll.payroll_finalizations")).rows[0].targets).toHaveLength(2);
});
it("권한·출처·JSON·과잉 필드·소속이 다른 검토 연결을 차단한다", async () => {
  const { id } = await finalize();
  for (const role of ["EMPLOYEE", "MANAGER"] as const) {
    const actor = { ...admin, roles: [role] };
    await expect(readFinalization(db, actor, "2026-11")).rejects.toMatchObject({ status: 403 });
    await expect(createReview(db, actor, id)).rejects.toMatchObject({ status: 403 });
    await expect(readAdjustments(db, actor, id)).rejects.toMatchObject({ status: 403 });
    await expect(recordAdjustment(db, actor, id, {})).rejects.toMatchObject({ status: 403 });
    await expect(reverseAdjustment(db, actor, id, {})).rejects.toMatchObject({ status: 403 });
  }
  const url = "http://localhost:3002/api/admin/settlements";
  expect((await settlementHttp(new Request(`${url}?month=2026-11`), "period")).status).toBe(401);
  const auth = await authPost(new Request("http://localhost:3002/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3002" }, body: JSON.stringify({ email: "admin@example.com", password: initialPassword }) }));
  const cookie = auth.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  const headers = { Cookie: cookie, Origin: "http://localhost:3002", "Content-Type": "application/json" };
  expect((await settlementHttp(new Request(url, { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body: "{}" }), "review", id)).status).toBe(403);
  expect((await settlementHttp(new Request(url, { method: "POST", headers, body: "{" }), "review", id)).status).toBe(400);
  expect((await settlementHttp(new Request(url, { method: "POST", headers, body: '{"amount":1}' }), "review", id)).status).toBe(400);
  const response = await settlementHttp(new Request(`${url}?month=2026-11`, { headers }), "period"); expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(recordAdjustment(db, admin, id, { reviewId: "wrong", reason: "검토", revision: "stale", requestKey: "wrong" })).rejects.toMatchObject({ status: 404 });
});
it("확정과 동시 변경되는 라인을 잠근 뒤 근거 불일치를 차단한다", async () => {
  const r = await runPayroll(db, admin, "employee", "2026-11");
  const view = await readFinalization(db, admin, "2026-11");
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("SELECT id FROM payroll.payroll_calculations WHERE id=$1 FOR UPDATE", [r.calculation.id]);
  const pending = finalizePeriod(db, admin, view.period!.id, { revision: view.revision, calculationIds: view.targets.map(t => t.calculationId) });
  // Attach rejection handling immediately, then release the concurrent writer deterministically.
  const outcome = pending.then(value => ({ value, error: null }), error => ({ value: null, error }));
  let waiting = false;
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      const state = await pool.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%payroll_calculations%' AND query NOT LIKE '%pg_stat_activity%') AS waiting");
      if (state.rows[0].waiting) { waiting = true; break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await client.query("UPDATE payroll.payroll_line_items SET gross_amount=gross_amount+1 WHERE payroll_calculation_id=$1", [r.calculation.id]);
    await client.query("COMMIT");
  } finally { await client.query("ROLLBACK"); client.release(); }
  expect((await outcome).error).toMatchObject({ status: 409 });
  expect(waiting).toBe(true);
  expect((await pool.query("SELECT status FROM payroll.payroll_periods")).rows[0].status).toBe("OPEN");
});

it("중도 퇴사자도 전체 계산에 포함하고 미계산 직원이 있는 월의 확정을 차단한다", async () => {
  const {batchPreview,runBatch} = await import("../../src/modules/payroll/batch");
  await pool.query("update employees set hired_at='2026-10-01',terminated_at='2026-11-05',active=false where id='manager'");
  await runPayroll(db,admin,"employee","2026-11");
  const pending = await readFinalization(db,admin,"2026-11");
  expect(pending.blockers).toContain("manager · 계산 필요");
  await expect(finalizePeriod(db,admin,pending.period!.id,{revision:pending.revision,calculationIds:pending.targets.map(t=>t.calculationId)})).rejects.toThrow("manager");
  const view = await batchPreview(db,admin,"2026-11");
  const done = await runBatch(db,admin,"2026-11",view.revision,false);
  expect(done.rows.map(r=>[r.id,r.status])).toEqual([["employee","기존 결과와 동일"],["manager","미확정"]]);
});

it("시스템 관리자는 직원 역할을 겸해도 수동·일괄 계산과 월 정산 대상에서 제외한다", async () => {
  const { batchPreview, runBatch } = await import("../../src/modules/payroll/batch");
  await pool.query("UPDATE employees SET hired_at = '2026-10-01' WHERE id = 'admin'");
  await pool.query("INSERT INTO employee_roles (employee_id, role) VALUES ('admin', 'EMPLOYEE') ON CONFLICT DO NOTHING");
  await expect(runPayroll(db, admin, "admin", "2026-11")).rejects.toMatchObject({ status: 400 });
  const preview = await batchPreview(db, admin, "2026-11");
  expect(preview.rows.map(row => row.id)).toEqual(["employee"]);
  await runBatch(db, admin, "2026-11", preview.revision, false);
  const view = await readFinalization(db, admin, "2026-11");
  expect(view.targets.map(target => target.employeeId)).toEqual(["employee"]);
  expect(view.blockers).toEqual([]);
});
