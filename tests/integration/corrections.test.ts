import { beforeEach, afterAll, describe, expect, it } from "vitest";
import { testPool, seed } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool(); process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { submitCorrection, decideCorrection, correctionInbox, readNotification } = await import("../../src/modules/attendance/correction-service");
const { getWorktime } = await import("../../src/modules/worktime/service");
const { getAttendance } = await import("../../src/modules/attendance/service");
const actor = (role: "ADMIN" | "EMPLOYEE" | "MANAGER" = "EMPLOYEE"): Principal => ({ employeeId: role.toLowerCase(), userId: role.toLowerCase(), name: role, email: "test@example.com", roles: [role], departmentIds: ["d1"], mustChangePassword: false });
const payload = () => ({ sessionId: "source", requestId: "request-1234", reason: "퇴근 누락 보완", changes: [{ operation: "ADD", eventType: "CLOCK_OUT", occurredAt: "2026-11-13T18:00:00+09:00" }] });
const decision = (id: string, value = "APPROVED") => ({ id, decision: value, reason: "기록 확인" });
beforeEach(async () => {
  await seed(pool); await seedAttendance(pool);
  await pool.query("update work_policies set settings='{\"correctionApproval\":\"REQUIRED\"}' where id='standard'");
  await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,calculation_version,work_policy_id,input_snapshot,status) values('source','employee','2026-11-13','2026-11-13T09:00:00+09:00',1,'standard','{}','OPEN')");
  await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('in','employee','source','CLOCK_IN','2026-11-13T09:00:00+09:00','PC','ACCEPTED','{}','original-in')");
});
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
describe("근태 정정·알림 통합", () => {
  it("관리자도 직원 화면에서는 본인 신청만 조회하고 승인 화면은 관리자만 조회한다", async () => {
    await submitCorrection(actor(), payload());
    const personal = await correctionInbox(actor("ADMIN"));
    expect(personal.requests).toHaveLength(0);
    expect(personal.canApprove).toBe(false);
    const approvals = await correctionInbox(actor("ADMIN"), "admin");
    expect(approvals.requests).toHaveLength(1);
    expect(approvals.canApprove).toBe(true);
    expect(approvals.sessions).toHaveLength(0);
    await expect(correctionInbox(actor(), "admin")).rejects.toThrow();
    await expect(correctionInbox(actor("MANAGER"), "admin")).rejects.toThrow();
  });
  it("신청자·처리자를 원본 ID와 별도로 이름으로 제공한다", async () => {
    await pool.query("update employees set name='김직원' where id='employee'");
    await pool.query("update employees set name='박관리자' where id='admin'");
    const request = await submitCorrection(actor(), payload());
    await decideCorrection(actor("ADMIN"), decision(request.id, "REJECTED"));
    const inbox = await correctionInbox(actor("ADMIN"), "admin");
    expect(inbox.requests[0]).toMatchObject({ employeeId: "employee", employeeName: "김직원", decidedBy: "admin", decidedByName: "박관리자" });
    expect(inbox.history.find(h => h.action === "REJECTED")?.actorName).toBe("박관리자");
    expect((await correctionInbox(actor("MANAGER"))).requests).toHaveLength(0);
  });
  it("변경 없는 정정은 거부하고 요청·계산을 생성하지 않는다", async () => {
    await expect(submitCorrection(actor(), { ...payload(), changes: [{ operation: "UPDATE", eventId: "in", eventType: "CLOCK_IN", occurredAt: "2026-11-13T09:00:00+09:00" }] })).rejects.toThrow("변경된 기록이 없습니다");
    expect((await pool.query("select * from correction_requests")).rowCount).toBe(0);
  });
  it("선택한 정정 세션도 본인 범위를 검사하며 신청 전 기록을 제공한다", async () => {
    expect((await correctionInbox(actor(), "employee", "source")).sessions[0].id).toBe("source");
    await expect(correctionInbox(actor("MANAGER"), "employee", "source")).rejects.toThrow("본인의 정정 대상");
    const request = await submitCorrection(actor(), payload());
    const inbox = await correctionInbox(actor("ADMIN"), "admin");
    expect(inbox.requests.find(r => r.id === request.id)?.beforeEvents).toMatchObject([{ id: "in", eventType: "CLOCK_IN" }]);
  });
  it("신청 이후 추가된 원본 이벤트를 신청 전 기록으로 표시하지 않는다", async () => {
    await submitCorrection(actor(), payload());
    await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id,recorded_at) values('late-out','employee','source','CLOCK_OUT','2026-11-13T18:00:00+09','PC','ACCEPTED','{}','late-out',now()+interval '1 second')");
    const inbox = await correctionInbox(actor());
    expect(inbox.requests[0].originalEvents).toHaveLength(2);
    expect(inbox.requests[0].beforeEvents).toMatchObject([{ id: "in" }]);
    expect(inbox.requests[0].beforeEvents).toHaveLength(1);
  });
  it("신청·승인·계산·알림·읽음 처리를 원본 보존과 함께 완료한다", async () => {
    const request = await submitCorrection(actor(), payload()); expect(request.status).toBe("PENDING");
    expect((await correctionInbox(actor("ADMIN"))).unreadCount).toBe(1);
    await decideCorrection(actor("ADMIN"), decision(request.id));
    const report = await getWorktime(actor(), "employee", { from: "2026-11-13", to: "2026-11-14", basis: "WORK_DATE" });
    expect(report.daily[0].actualWorkMinutes).toBe(540);
    expect(report.sessions[0].calculation.unresolvedReasons).not.toContain("CORRECTION_REPLAY_PENDING");
    expect((await pool.query("select * from work_sessions where calculation_version=2")).rowCount).toBe(1);
    expect((await pool.query("select * from attendance_events")).rowCount).toBe(1);
    expect((await getAttendance("employee")).state).toBe("NOT_STARTED");
    const inbox = await correctionInbox(actor()); expect(inbox.unreadCount).toBe(1);
    await readNotification(actor("MANAGER"), inbox.notifications[0].id); expect((await correctionInbox(actor())).unreadCount).toBe(1);
    await readNotification(actor(), inbox.notifications[0].id); expect((await correctionInbox(actor())).unreadCount).toBe(0);
    await expect(pool.query("delete from correction_history")).rejects.toThrow(/append-only/);
    await expect(pool.query("update correction_requests set reason='changed' where id=$1", [request.id])).rejects.toThrow(/immutable/);
  });
  it("중복 신청·동시 승인은 중복 계산과 알림을 만들지 않는다", async () => {
    const [a, b] = await Promise.all([submitCorrection(actor(), payload()), submitCorrection(actor(), payload())]); expect(a.id).toBe(b.id);
    await Promise.all([decideCorrection(actor("ADMIN"), decision(a.id)), decideCorrection(actor("ADMIN"), decision(a.id))]);
    expect((await pool.query("select * from notifications where kind='APPROVED'")).rowCount).toBe(1);
    expect((await pool.query("select * from work_sessions where calculation_version>1")).rowCount).toBe(1);
    await expect(submitCorrection(actor(), { ...payload(), reason: "다른 내용" })).rejects.toThrow(/요청 ID/);
    await expect(decideCorrection(actor("ADMIN"), decision(a.id, "REJECTED"))).rejects.toThrow(/이미 처리/);
  });
  it("권한 없는 승인·다른 직원 세션 신청·본인 승인을 차단한다", async () => {
    const r = await submitCorrection(actor(), payload());
    await expect(decideCorrection(actor("MANAGER"), decision(r.id))).rejects.toThrow();
    await expect(submitCorrection(actor("MANAGER"), payload())).rejects.toThrow(/본인의/);
    await expect(decideCorrection({ ...actor(), roles: ["ADMIN"] }, decision(r.id))).rejects.toThrow(/본인/);
    expect((await correctionInbox(actor("MANAGER"))).requests).toHaveLength(0);
  });
  it("반려는 계산하지 않고 사유와 결과 알림을 보존한다", async () => {
    const r = await submitCorrection(actor(), payload()); await decideCorrection(actor("ADMIN"), decision(r.id, "REJECTED"));
    expect((await pool.query("select * from work_sessions where calculation_version>1")).rowCount).toBe(0);
    expect((await correctionInbox(actor())).requests[0].decisionReason).toBe("기록 확인");
  });
  it("미정 정책은 승인 불가, 승인 불필요 정책은 즉시 반영한다", async () => {
    await pool.query("update work_policies set settings='{}'");
    const r = await submitCorrection(actor(), payload()); expect(r.status).toBe("UNDECIDED");
    await expect(decideCorrection(actor("ADMIN"), decision(r.id))).rejects.toThrow(/미정/);
    await decideCorrection(actor("ADMIN"), decision(r.id, "REJECTED"));
    await pool.query("update work_policies set settings='{\"correctionApproval\":\"NOT_REQUIRED\"}'");
    const r2 = await submitCorrection(actor(), { ...payload(), requestId: "request-auto" }); expect(r2.status).toBe("APPROVED");
  });
  it("신청 이후 원본이 바뀌면 승인을 차단한다", async () => {
    const r = await submitCorrection(actor(), payload());
    await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('break','employee','source','BREAK_START','2026-11-13T12:00:00+09:00','PC','ACCEPTED','{}','extra-break')");
    await expect(decideCorrection(actor("ADMIN"), decision(r.id))).rejects.toThrow();
    expect((await correctionInbox(actor())).requests[0].status).toBe("PENDING");
  });
  it("정정으로 월 경계를 넘으면 실제 시각 기준 다음 달에 집계한다", async () => {
    await pool.query("update work_sessions set work_date='2026-10-31',clock_in_at='2026-10-31T23:00:00+09:00' where id='source'");
    // Keep immutable raw events intact; use a separate October source with its own events.
    await pool.query("TRUNCATE attendance_events CASCADE");
    await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('oct-in','employee','source','CLOCK_IN','2026-10-31T23:00:00+09:00','PC','ACCEPTED','{}','oct-original')");
    const r = await submitCorrection(actor(), { ...payload(), changes: [{ operation: "ADD", eventType: "CLOCK_OUT", occurredAt: "2026-11-01T02:00:00+09:00" }] });
    await decideCorrection(actor("ADMIN"), decision(r.id));
    const report = await getWorktime(actor(), "employee", { from: "2026-11-01", to: "2026-11-02", basis: "ACTUAL_TIME" });
    expect(report.daily[0].actualWorkMinutes).toBe(120);
    expect(report.sessions[0].calculationVersion).toBe(2);
  });
  it("다른 근무 세션과 겹치는 정정을 거부하고 요청·알림을 저장하지 않는다", async () => {
    await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) values('other','employee','2026-11-14','2026-11-14T09:00:00+09:00','2026-11-14T18:00:00+09:00',1,'standard','{}','UNRESOLVED')");
    await expect(submitCorrection(actor(), { ...payload(), changes: [{ operation: "ADD", eventType: "CLOCK_OUT", occurredAt: "2026-11-14T10:00:00+09:00" }] })).rejects.toThrow(/겹칩니다/);
    expect((await pool.query("select * from correction_requests")).rowCount).toBe(0);
    expect((await pool.query("select * from notifications")).rowCount).toBe(0);
  });
  it("임금 재계산은 승인 정정을 사용하고 이전 계산을 보존한다", async () => {
    const { seedPayroll } = await import("../payroll-fixtures");
    await seedPayroll(pool);
    await pool.query("update work_policies set settings=settings || '{\"correctionApproval\":\"REQUIRED\"}'::jsonb");
    const { getDb } = await import("../../src/db");
    const { runPayroll } = await import("../../src/modules/payroll/calculation-service");
    const before = await runPayroll(getDb(), actor("ADMIN"), "employee", "2026-11");
    const r = await submitCorrection(actor(), { ...payload(), sessionId: "wage-source", changes: [{ operation: "UPDATE", eventId: "wage-source-3", eventType: "CLOCK_OUT", occurredAt: "2026-11-13T19:00:00+09:00" }] });
    await decideCorrection(actor("ADMIN"), decision(r.id));
    const after = await runPayroll(getDb(), actor("ADMIN"), "employee", "2026-11");
    expect(after.calculation.calculationVersion).toBe(2);
    expect(after.result!.actualWorkMinutes).toBe("540");
    expect(before.calculation.totalCalculatedPay).toBe("100000");
    expect((await pool.query("select * from payroll.payroll_calculations")).rowCount).toBe(2);
  });

});

describe("직권 정정", () => {
  const date = "2026-11-13";
  const direct = { ...payload(), employeeId: "employee", workDate: date };
  async function review(principal: Principal, body: Omit<typeof direct, "sessionId" | "changes"> & { sessionId: string | null; changes: (typeof direct.changes[number] & { eventId?: string })[] } = direct) {
    const { changeDirectCorrection } = await import("../../src/modules/attendance/correction-service");
    const result = await changeDirectCorrection(principal, { ...body, preview: true });
    if (result.saved) throw new Error("검토 단계에서 저장되었습니다.");
    return result;
  }

  it("관리자 본인과 부서장이 담당 직원을 처리하고 다른 역할과 범위를 제한한다", async () => {
    const { getDirectCorrection } = await import("../../src/modules/attendance/correction-service");
    const manager = actor("MANAGER"), admin = actor("ADMIN");
    await expect(getDirectCorrection(manager, "employee", date)).resolves.toMatchObject({ sessionId: "source" });
    await expect(getDirectCorrection(manager, "manager", date)).rejects.toMatchObject({ status: 403 });
    await expect(getDirectCorrection(manager, "admin", date)).rejects.toMatchObject({ status: 403 });
    await expect(getDirectCorrection(actor(), "employee", date)).rejects.toMatchObject({ status: 403 });
    await pool.query("update employees set department_id='d2' where id='new'");
    await expect(getDirectCorrection(manager, "new", date)).rejects.toMatchObject({ status: 403 });
    await pool.query("insert into employee_roles(employee_id,role) values('new','MANAGER')");
    await pool.query("update employees set department_id='d1' where id='new'");
    await expect(getDirectCorrection(manager, "new", date)).rejects.toMatchObject({ status: 403 });
    await expect(getDirectCorrection(admin, "manager", date)).resolves.toMatchObject({ sessionId: null });
    await expect(getDirectCorrection(admin, "admin", date)).resolves.toMatchObject({ sessionId: null });
  });

  it("부서장 반영과 재시도는 원본을 보존하고 정정·감사·알림·계산을 한 번 저장한다", async () => {
    const { changeDirectCorrection } = await import("../../src/modules/attendance/correction-service");
    const manager = actor("MANAGER");
    const preview = await review(manager);
    expect(preview.months).toEqual([{ month: "2026-11" }]);
    expect(preview.afterTotals).toMatchObject({ actual: 540, provisional: false });
    await expect(changeDirectCorrection(manager, { ...direct, reason: "다른 사유", review: preview.review })).rejects.toMatchObject({ status: 409 });
    const apply = { ...direct, review: preview.review };
    await expect(changeDirectCorrection(manager, apply)).resolves.toMatchObject({ saved: true });
    await expect(changeDirectCorrection(manager, apply)).resolves.toMatchObject({ saved: true });
    expect((await pool.query("select id, event_type from attendance_events")).rows).toEqual([{ id: "in", event_type: "CLOCK_IN" }]);
    expect((await pool.query("select clock_out_at from work_sessions where id='source'")).rows[0].clock_out_at).toBeNull();
    expect((await pool.query("select calculation_version from work_sessions order by calculation_version")).rows).toEqual([{ calculation_version: 1 }, { calculation_version: 2 }]);
    expect((await pool.query("select approval_policy, decided_by from correction_requests")).rows).toEqual([{ approval_policy: "ADMINISTRATIVE", decided_by: "manager" }]);
    expect((await pool.query("select action, actor_id from payroll.audit_logs")).rows).toEqual([{ action: "attendance.direct-correction", actor_id: "manager" }]);
    expect((await pool.query("select kind, employee_id from notifications")).rows).toEqual([{ kind: "ADMINISTRATIVE", employee_id: "employee" }]);
    const added = preview.after.find(event => event.eventType === "CLOCK_OUT")!;
    const again = { ...direct, requestId: "request-again", changes: [{ operation: "UPDATE", eventId: added.id, eventType: "CLOCK_OUT", occurredAt: "2026-11-13T17:37:00+09:00" }] };
    const second = await review(manager, again);
    await expect(changeDirectCorrection(manager, { ...again, review: second.review })).resolves.toMatchObject({ saved: true });
    expect((await pool.query("select max(calculation_version) as version from work_sessions")).rows[0].version).toBe(3);
  });

  it("관리자가 누락된 본인 근무를 등록하면서 확정 정산을 보존한다", async () => {
    const { changeDirectCorrection } = await import("../../src/modules/attendance/correction-service");
    const admin = actor("ADMIN");
    const body = { ...direct, employeeId: "admin", sessionId: null, changes: [
      { operation: "ADD", eventType: "CLOCK_IN", occurredAt: "2026-11-13T09:00:00+09:00" },
      ...direct.changes,
    ] };
    await pool.query("truncate payroll.payroll_periods cascade");
    try {
      await pool.query("insert into payroll.payroll_periods(id,period_start,period_end,status,finalized_at) values('final','2026-11-01','2026-12-01','FINALIZED',now())");
      const finalized = (await pool.query("select * from payroll.payroll_periods")).rows;
      const preview = await review(admin, body);
      expect(preview.months).toEqual([{ month: "2026-11", finalized: true }]);
      await expect(changeDirectCorrection(admin, { ...body, review: preview.review })).resolves.toMatchObject({ saved: true });
      await expect(changeDirectCorrection(admin, { ...body, review: preview.review })).resolves.toMatchObject({ saved: true });
      expect((await pool.query("select * from payroll.payroll_periods")).rows).toEqual(finalized);
      expect((await pool.query("select * from attendance_events where employee_id='admin'")).rowCount).toBe(0);
      expect((await pool.query("select input_snapshot from work_sessions where employee_id='admin' and calculation_version=1")).rows[0].input_snapshot).toEqual({ origin: "ADMINISTRATIVE" });
    } finally {
      await pool.query("truncate payroll.payroll_periods cascade");
    }
  });

  it("직원 신청이 처리 대기 중이면 직권 반영을 막는다", async () => {
    await submitCorrection(actor(), payload());
    await expect(review(actor("MANAGER"), { ...direct, requestId: "direct-pending" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("처리 대기") });
  });
});

it("월 경계를 넘는 직권 정정은 실제 근무가 속한 정산월을 표시한다", async () => {
  const { changeDirectCorrection } = await import("../../src/modules/attendance/correction-service");
  const admin = actor("ADMIN");
  const body = { employeeId: "admin", workDate: "2026-10-31", sessionId: null, requestId: "cross-month", reason: "야간 기록 보완", preview: true };
  const preview = (end: string) => changeDirectCorrection(admin, { ...body, changes: [
    { operation: "ADD", eventType: "CLOCK_IN", occurredAt: "2026-10-31T22:00:00+09:00" },
    { operation: "ADD", eventType: "CLOCK_OUT", occurredAt: end },
  ] });
  await expect(preview("2026-11-01T00:00:00+09:00")).resolves.toMatchObject({ months: [{ month: "2026-10" }] });
  const overnight = await preview("2026-11-01T01:00:00+09:00");
  expect(overnight.months.map(month => month.month)).toEqual(["2026-10", "2026-11"]);
});
