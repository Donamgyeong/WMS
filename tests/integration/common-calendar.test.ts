import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testPool, seed } from "../fixtures";
import { getPersonalCalendar, changeCalendar, getCalendarConfiguration } from "@/modules/calendar/service";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
import type { Principal } from "@/modules/identity/domain";
const pool = testPool();
const principal = (id: string): Principal => ({ employeeId: id, userId: id, roles: [id === "admin" ? "ADMIN" : "EMPLOYEE"], managedDepartmentIds: [] }) as unknown as Principal;
beforeEach(async () => {
  await seed(pool);
  await pool.query("TRUNCATE holiday_calendars CASCADE");
  await pool.query("insert into holiday_calendars(id,name,timezone) values($1,'공통 휴일','Asia/Seoul')", [COMMON_CALENDAR_ID]);
});
afterAll(async () => { await pool.end(); });
describe("공통 캘린더", () => {
  it("배정 없이 모든 직원에게 같은 휴일·근무일을 제공한다", async () => {
    await pool.query("insert into holidays(id,calendar_id,holiday_date,name,holiday_type,source) values('h',$1,'2026-11-20','회사 휴일','COMPANY','MANUAL')", [COMMON_CALENDAR_ID]);
    for (const id of ["employee", "admin"]) {
      const result = await getPersonalCalendar(principal(id), {from:"2026-11-19",to:"2026-11-24"});
      expect(result.holidays.map(h=>h.name)).toEqual(["회사 휴일"]);
      expect(result.schedules.map(s=>s.dayType)).toEqual(["WORKDAY","HOLIDAY","DAY_OFF","DAY_OFF","WORKDAY"]);
      expect(result.schedules.map(s=>s.isWorkScheduled)).toEqual([true,false,false,false,true]);
    }
  });
  it("직원 배정과 무관하게 유효한 정책의 휴무 요일을 따른다", async () => {
    await pool.query("TRUNCATE work_policies CASCADE");
    await pool.query(`insert into work_policies(id,name,version,effective_from,settings) values('sunday','기본',1,'2020-01-01','{"restWeekdays":[0]}')`);
    const result = await getPersonalCalendar(principal("employee"), {from:"2026-11-21",to:"2026-11-23"});
    expect(result.schedules.map(s=>s.dayType)).toEqual(["WORKDAY","DAY_OFF"]); // 토 근무일, 일 휴무일
    await pool.query("update work_policies set archived_at=now()");
    expect((await getPersonalCalendar(principal("employee"), {from:"2026-11-21",to:"2026-11-22"})).schedules[0].dayType).toBe("DAY_OFF");
  });
  it("개인 일정으로 공통 기준을 덮어쓰지 않는다", async () => {
    await pool.query("insert into work_schedules(id,employee_id,work_date,day_type,is_work_scheduled) values('legacy','employee','2026-11-19','HOLIDAY',false)");
    expect((await getPersonalCalendar(principal("employee"),{from:"2026-11-19",to:"2026-11-20"})).schedules[0].dayType).toBe("WORKDAY");
  });
  it("관리자도 추가 캘린더·배정·개인 일정은 등록할 수 없다", async () => {
    const {revision} = await getCalendarConfiguration(principal("admin"));
    await expect(changeCalendar(principal("admin"), {kind:"calendar",name:"추가",revision,reason:"검증"})).rejects.toMatchObject({status:400});
  });
});
