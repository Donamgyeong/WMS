-- Preserve all prior configuration before consolidating the active calendar.
LOCK TABLE holiday_calendars, holidays, employee_calendar_assignments, work_schedules IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO calendar_changes(id, actor_id, kind, reason, before, after)
SELECT 'common-calendar-migration-v1', 'SYSTEM_MIGRATION', 'calendar.consolidate',
 '공통 캘린더·주말 휴무·평일 근무 기준 전환',
 jsonb_build_object('calendars',(SELECT coalesce(jsonb_agg(t),'[]') FROM holiday_calendars t),
 'holidays',(SELECT coalesce(jsonb_agg(t),'[]') FROM holidays t),
 'assignments',(SELECT coalesce(jsonb_agg(t),'[]') FROM employee_calendar_assignments t),
 'schedules',(SELECT coalesce(jsonb_agg(t),'[]') FROM work_schedules t)),
 '{"calendarId":"common-holidays","rule":"registered=HOLIDAY,weekend=DAY_OFF,other=WORKDAY"}'::jsonb;
--> statement-breakpoint
INSERT INTO holiday_calendars(id,name,timezone) VALUES('common-holidays','공통 휴일','Asia/Seoul') ON CONFLICT(id) DO UPDATE SET name='공통 휴일',timezone='Asia/Seoul';
--> statement-breakpoint
-- Point references at the retained row before removing duplicate date/name entries.
UPDATE work_schedules w SET holiday_id = d.kept
FROM (SELECT id, min(id) OVER (PARTITION BY holiday_date,name) AS kept FROM holidays) d
WHERE w.holiday_id=d.id AND d.id<>d.kept;
--> statement-breakpoint
DELETE FROM holidays h USING (SELECT id, min(id) OVER (PARTITION BY holiday_date,name) AS kept FROM holidays) d WHERE h.id=d.id AND d.id<>d.kept;
--> statement-breakpoint
UPDATE holidays SET calendar_id='common-holidays';
--> statement-breakpoint
DELETE FROM employee_calendar_assignments;
--> statement-breakpoint
DELETE FROM holiday_calendars WHERE id<>'common-holidays';
--> statement-breakpoint
-- Legacy personal schedules are retained in the immutable migration evidence above.
DELETE FROM work_schedules;
