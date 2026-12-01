import { sql } from "drizzle-orm";
import { pgTable, text, boolean, date, integer, unique, check, jsonb } from "drizzle-orm/pg-core";
import { id, employeeId, effective, instant } from "./common";
export const holidayCalendars = pgTable("holiday_calendars", {id:id(), name:text("name").notNull(), timezone:text("timezone").notNull()});
export const holidays = pgTable("holidays", {id:id(), calendarId:text("calendar_id").notNull().references(()=>holidayCalendars.id), holidayDate:date("holiday_date").notNull(), name:text("name").notNull(), holidayType:text("holiday_type",{enum:["PUBLIC","SUBSTITUTE","COMPANY"]}).notNull(), isPaid:boolean("is_paid"), source:text("source").notNull()},t=>[unique("holiday_calendar_date_name").on(t.calendarId,t.holidayDate,t.name)]);
export const employeeCalendarAssignments = pgTable("employee_calendar_assignments",{id:id(),employeeId:employeeId(),calendarId:text("calendar_id").notNull().references(()=>holidayCalendars.id),...effective()});
export const workSchedules = pgTable("work_schedules",{id:id(),employeeId:employeeId(),workDate:date("work_date").notNull(),dayType:text("day_type",{enum:["WORKDAY","HOLIDAY","DAY_OFF"]}).notNull(),requiredWorkMinutes:integer("required_work_minutes"),holidayId:text("holiday_id").references(()=>holidays.id),isWorkScheduled:boolean("is_work_scheduled").notNull()},t=>[unique("employee_work_date").on(t.employeeId,t.workDate),check("schedule_minutes",sql`${t.requiredWorkMinutes} IS NULL OR ${t.requiredWorkMinutes}>=0`)]);
export const leaveRecords = pgTable("leave_records",{id:id(),employeeId:employeeId(),externalLeaveId:text("external_leave_id").unique(),leaveType:text("leave_type").notNull(),leavePart:text("leave_part",{enum:["AM","PM"]}),startAt:instant("start_at").notNull(),endAt:instant("end_at").notNull(),approvedStatus:text("approved_status",{enum:["PENDING","APPROVED","REJECTED","CANCELLED"]}).notNull(),syncedAt:instant("synced_at"),source:text("source",{enum:["MANUAL","DAOFFICE","LEGACY"]}).notNull().default("LEGACY"),groupId:text("group_id"),note:text("note")},t=>[check("leave_interval",sql`${t.startAt}<${t.endAt}`),check("leave_part_values",sql`${t.leavePart} IS NULL OR ${t.leavePart} IN ('AM','PM')`),check("leave_part_required",sql`${t.leaveType}<>'QUARTER_DAY' OR ${t.leavePart} IS NOT NULL`),check("leave_manual_type",sql`${t.source}<>'MANUAL' OR ${t.leaveType} IN ('ANNUAL','HALF_DAY','QUARTER_DAY','HOURLY','UNPAID_LEAVE')`),check("leave_manual_part",sql`${t.source}<>'MANUAL' OR ${t.leaveType} NOT IN ('HALF_DAY','QUARTER_DAY','HOURLY') OR ${t.leavePart} IS NOT NULL`)]);

// Active rows may be edited/excluded; every before/after image is retained separately.
export const calendarChanges = pgTable("calendar_changes", {
  id: id(), actorId: text("actor_id").notNull(), kind: text("kind").notNull(),
  reason: text("reason").notNull(), before: jsonb("before").notNull(), after: jsonb("after").notNull(),
  createdAt: instant("created_at").notNull().defaultNow(),
});
