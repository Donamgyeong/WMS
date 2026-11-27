import assert from "node:assert/strict";
import { verifyPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import type { Tx } from "../src/modules/worktime/repository";

export async function verifyOctoberDemo(tx: Tx, password: string) {
  const { rows: [counts] } = await tx.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from departments) as departments,
      (select count(*)::int from employees) as people,
      (select count(*)::int from employee_roles where role = 'ADMIN') as admins,
      (select count(*)::int from employee_roles where role = 'EMPLOYEE') as employees,
      (select count(distinct department_id)::int from employees) as staffed_departments,
      (select count(distinct employee_id)::int from work_sessions) as workers,
      (select count(*)::int from work_sessions where calculation_version = 1) as sessions,
      (select count(*)::int from work_sessions where work_date < '2026-10-01' or work_date >= '2026-11-01') as out_of_month,
      (select count(*)::int from work_sessions where status = 'INCOMPLETE') as missing_clock_out,
      (select count(*)::int from work_sessions where calculation_version > 1 and actual_work_minutes = 480 and break_minutes = 60) as normal_days,
      (select count(*)::int from work_sessions where calculation_version > 1 and required_work_minutes = 480 and actual_work_minutes < 480) as short_days,
      (select count(*)::int from work_sessions where calculation_version = 1 and (clock_in_at at time zone 'Asia/Seoul')::time > '10:00') as late_starts,
      (select count(*)::int from work_sessions where calculation_version > 1 and required_work_minutes = 480 and break_minutes < 60) as short_breaks,
      (select count(*)::int from work_sessions where calculation_version = 1 and (clock_out_at at time zone 'Asia/Seoul')::date > work_date) as overnight,
      (select count(*)::int from work_segments where is_overtime and not coalesce(is_night, false)) as overtime_segments,
      (select count(*)::int from work_segments where is_night and is_overtime) as night_overtime_segments,
      (select count(*)::int from work_segments where is_holiday_work) as holiday_segments,
      (select count(*)::int from work_sessions where calculation_version = 1 and required_work_minutes = 0 and work_date <> '2026-10-16') as weekend_sessions,
      (select count(*)::int from attendance_events where verification_status = 'REJECTED') as rejected_events,
      (select count(*)::int from attendance_events) as events,
      (select count(distinct source)::int from attendance_events) as event_sources,
      (select count(*)::int from leave_records where leave_type = 'ANNUAL') as annual_leaves,
      (select count(*)::int from leave_records where leave_type = 'HALF_DAY') as half_day_leaves,
      (select count(*)::int from payroll.compensation_contracts
        where base_salary > 0 and overtime_hourly_rate > 0 and included_overtime_minutes = 960 and hourly_rate is null and fixed_overtime_allowance is null) as contracts,
      (select count(*)::int from payroll.payroll_finalizations) as finalizations
  `);
  for (const [key, expected] of Object.entries({
    departments: 3, people: 21, admins: 1, employees: 20, staffed_departments: 3,
    workers: 20, contracts: 20, out_of_month: 0, event_sources: 2, finalizations: 0,
  })) {
    assert.equal(counts[key], expected, key);
  }
  for (const key of ["sessions", "events", "missing_clock_out", "normal_days", "short_days",
    "late_starts", "short_breaks", "overnight", "overtime_segments", "night_overtime_segments",
    "holiday_segments", "weekend_sessions", "rejected_events", "annual_leaves", "half_day_leaves"]) {
    assert.ok(counts[key] > 0, key);
  }
  const { rows: [admin] } = await tx.execute<{ password: string }>(sql`
    select a.password from auth_accounts a join auth_users u on u.id = a.user_id
    where u.email = 'admin@wms.example' and a.provider_id = 'credential'
  `);
  assert.ok(await verifyPassword({ hash: admin.password, password }), "admin credential");
  return counts;
}
