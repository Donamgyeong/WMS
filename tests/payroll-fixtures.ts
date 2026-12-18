import type { Pool } from "pg";
import { seed } from "./fixtures";
import { seedAttendance } from "./attendance-fixtures";
import { defaultSettings } from "../src/modules/policy/settings";
export const payrollSettings = { ...defaultSettings, allocation: "CHRONOLOGICAL", allowanceComparison: "ENSURE_STATUTORY", rounding: "HALF_UP", monthAttribution: "WORK_DATE", nightEndHour: 6, weekStartsOn: 1, nonOvertimeNight: "BASE_ONLY", overtimeApproval: "NOT_REQUIRED" };
export async function seedPayroll(pool: Pool) {
  await seed(pool); await seedAttendance(pool); await pool.query("TRUNCATE payroll.payroll_periods CASCADE");
  // Only employee was employed during the November 2026 settlement fixture.
  await pool.query("UPDATE employees SET hired_at=CASE WHEN id='employee' THEN DATE '2020-01-01' ELSE DATE '2026-12-01' END");
  // 기본급은 재직일 기준 일할이다. 기본 시나리오는 근무일 하루(2026-11-13)만 재직한 것으로 두어 결근 공제를 없앤다.
  await setEmployment(pool, "2026-11-13", "2026-11-13");
  await pool.query("UPDATE work_policies SET settings=$1::jsonb WHERE id='standard'", [JSON.stringify(payrollSettings)]);
  await pool.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,base_salary,overtime_hourly_rate) VALUES('contract','employee','2020-01-01',3000000,15000)");
  await addPayrollSource(pool);
}
export async function addPayrollSource(pool: Pool, id = "wage-source", date = "2026-11-13", end = `${date}T20:00:00+09:00`) {
  await pool.query("INSERT INTO work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) VALUES($1,'employee',$2,$3,$4,1,'standard','{}','UNRESOLVED')", [id, date, `${date}T09:00:00+09:00`, end]);
  for (const [i, type, time] of [[0, "CLOCK_IN", `${date}T09:00:00+09:00`], [1, "BREAK_START", `${date}T12:00:00+09:00`], [2, "BREAK_END", `${date}T13:00:00+09:00`], [3, "CLOCK_OUT", end]] as const) await pool.query("INSERT INTO attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) VALUES($1,'employee',$2,$3,$4,'PC','ACCEPTED','{}',$1)", [`${id}-${i}`, id, type, time]);
  await pool.query("INSERT INTO work_schedules(id,employee_id,work_date,day_type,is_work_scheduled) VALUES($1,'employee',$2,'WORKDAY',true)", [id, date]);
}
/** 직원의 재직 기간(퇴사일 포함)을 지정한다. 기본급 일할 계산의 기준이다. */
export async function setEmployment(pool: Pool, hiredAt: string, terminatedAt: string | null, id = "employee") {
  await pool.query("UPDATE employees SET hired_at=$2, terminated_at=$3 WHERE id=$1", [id, hiredAt, terminatedAt]);
}
