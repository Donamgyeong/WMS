import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPool, seed } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool(); process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getCalendarConfiguration, changeCalendar } = await import("../../src/modules/calendar/service");
const { getPersonalAttendance } = await import("../../src/modules/calendar/personal-service");
const employee: Principal = { userId: "employee", employeeId: "employee", name: "직원", email: "employee@example.com", roles: ["EMPLOYEE"], departmentIds: [], mustChangePassword: false };
const admin: Principal = { ...employee, userId: "admin", employeeId: "admin", roles: ["ADMIN"] };
const range = { from: "2026-11-01", to: "2026-12-01" };
beforeEach(async () => { await seed(pool); await seedAttendance(pool); await pool.query("TRUNCATE holiday_calendars, calendar_changes CASCADE"); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
describe("휴일·개인 일정 관리", () => {
  it("직원·부서장은 등록과 관리자 편집 데이터 조회가 불가능하다", async () => {
    for (const p of [employee, { ...employee, roles: ["MANAGER"] as Principal["roles"] }, { ...admin, mustChangePassword: true }]) {
      await expect(getCalendarConfiguration(p)).rejects.toMatchObject({ status: 403 });
      await expect(changeCalendar(p, {})).rejects.toMatchObject({ status: 403 });
    }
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
});
