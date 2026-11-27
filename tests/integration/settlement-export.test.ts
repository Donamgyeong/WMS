import ExcelJS from "exceljs";
import { afterAll, beforeEach, expect, it } from "vitest";
import { initialPassword, testPool } from "../fixtures";
import { payrollSettings, seedPayroll } from "../payroll-fixtures";
import type { Principal } from "../../src/modules/identity/domain";

const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BETTER_AUTH_URL = "http://localhost:3002";
process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";
const { getDb } = await import("../../src/db");
const { runPayroll } = await import("../../src/modules/payroll/calculation-service");
const { createReview, finalizePeriod, readFinalization, recordAdjustment, reverseAdjustment } = await import("../../src/modules/settlement/service");
const { POST: exportPost } = await import("../../src/app/api/admin/payroll/reports/export/route");
const { POST: authPost } = await import("../../src/app/api/auth/[...all]/route");
const db = getDb();
const admin: Principal = { employeeId: "admin", userId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
const origin = "http://localhost:3002";
const json = { "Content-Type": "application/json", Origin: origin };
beforeEach(async () => { await seedPayroll(pool); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });

async function signIn(id: string) {
  const response = await authPost(new Request(`${origin}/api/auth/sign-in/email`, {
    method: "POST", headers: json, body: JSON.stringify({ email: `${id}@example.com`, password: initialPassword }),
  }));
  expect(response.status).toBe(200);
  return response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
}
function request(cookie: string, override = {}, headers = json) {
  return exportPost(new Request(`${origin}/api/admin/payroll/reports/export`, {
    method: "POST", headers: { ...headers, Cookie: cookie },
    body: JSON.stringify({ month: "2026-11", format: "summary", ...override }),
  }));
}

it("확정 계산과 상세 구간·정정·취소를 같은 버전으로 내보내고 파일 해시를 연결한다", async () => {
  await pool.query("UPDATE work_policies SET settings='{}'");
  const previous = await runPayroll(db, admin, "employee", "2026-11");
  const cookie = await signIn("admin");
  const draft = await request(cookie, { status: "UNRESOLVED" });
  expect(draft.status).toBe(200);
  const draftBook = await new ExcelJS.Workbook().xlsx.load(await draft.arrayBuffer());
  expect(draftBook.worksheets[0].getCell("L7").value).toBeNull();

  await pool.query("UPDATE work_policies SET settings=$1::jsonb", [JSON.stringify(payrollSettings)]);
  const latest = await runPayroll(db, admin, "employee", "2026-11");
  const final = await readFinalization(db, admin, "2026-11");
  await finalizePeriod(db, admin, final.period!.id, { revision: final.revision, calculationIds: [latest.calculation.id] });
  await pool.query("UPDATE payroll.compensation_contracts SET base_salary=6000000");
  const review = await createReview(db, admin, latest.calculation.id);
  const adjustment = await recordAdjustment(db, admin, latest.calculation.id, {
    reason: "=1+1", reviewId: review.id, revision: review.adjustmentRevision, requestKey: "adjust",
  });
  const totals = await createReview(db, admin, latest.calculation.id);
  await reverseAdjustment(db, admin, adjustment.id, { reason: "근거 재검토", revision: totals.adjustmentRevision, requestKey: "cancel" });

  const response = await request(cookie, { format: "detail", department: "d1", search: "employee", status: "FINALIZED" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toContain("settlement-detail-2026-11.xlsx");
  const [summary, lines, adjustments] = (await new ExcelJS.Workbook().xlsx.load(await response.arrayBuffer())).worksheets;
  expect(summary.getCell("R7").value).toBe(latest.calculation.id);
  expect(summary.getCell("R7").value).not.toBe(previous.calculation.id);
  expect(summary.getCell("M7").value).toBe(100000);
  expect(summary.getCell("N7").value).toBe(0);
  expect(summary.getCell("O7").value).toBe(100000);
  expect(lines.getCell("B7").value).toBe("2026-11-13");
  expect(lines.getCell("P7").value).toBe(latest.calculation.id);
  expect(adjustments.getCell("C7").value).toBe(100000);
  expect(adjustments.getCell("D7").type).toBe(ExcelJS.ValueType.String);
  expect(adjustments.getCell("C8").value).toBe(-100000);
  const audit = (await pool.query("SELECT action, actor_id, metadata FROM payroll.audit_logs WHERE action LIKE 'report.export.%' AND metadata->>'format'='detail' ORDER BY occurred_at")).rows;
  expect(audit.map(row => row.action)).toEqual(["report.export.requested", "report.export.generated"]);
  expect(audit[0].actor_id).toBe("admin");
  expect(audit[1].metadata.requestId).toBe(audit[0].metadata.requestId);
  expect(audit[1].metadata.calculations).toEqual([{ calculationId: latest.calculation.id, version: 2 }]);
  expect(audit[1].metadata.sha256).toMatch(/^[a-f0-9]{64}$/);
});

it("직원·부서장·잘못된 출처와 조회 조건을 거부하고 감사 저장 실패 시 파일을 반환하지 않는다", async () => {
  await runPayroll(db, admin, "employee", "2026-11");
  expect((await request("")).status).toBe(401);
  for (const id of ["employee", "manager"]) expect((await request(await signIn(id))).status).toBe(403);
  const cookie = await signIn("admin");
  expect((await request(cookie, {}, { ...json, Origin: "https://example.test" })).status).toBe(403);
  expect((await request(cookie, { month: "2026-13" })).status).toBe(400);
  expect((await request(cookie, { status: "UNRESOLVED" })).status).toBe(404);
  expect((await request(cookie, { department: "d2" })).status).toBe(404);
  expect((await request(cookie, { calculationId: "injected" })).status).toBe(400);
  await pool.query("ALTER TABLE payroll.audit_logs ADD CONSTRAINT test_export_audit CHECK (action <> 'report.export.generated')");
  try {
    const failed = await request(cookie);
    expect(failed.status).toBe(500);
    expect(failed.headers.get("content-disposition")).toBeNull();
    expect((await pool.query("SELECT action FROM payroll.audit_logs WHERE action LIKE 'report.export.%' ORDER BY occurred_at")).rows.map(row => row.action))
      .toEqual(["report.export.requested", "report.export.failed"]);
  } finally {
    await pool.query("ALTER TABLE payroll.audit_logs DROP CONSTRAINT test_export_audit");
  }
});
