import "server-only";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "@/db/schema";
import { holidayCalendars, holidays, calendarChanges } from "@/db/schema";
import { CalendarError } from "@/modules/calendar/domain";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
import { fetchHolidays } from "./client";
export async function importHudy(db: NodePgDatabase<typeof schema>, calendarId: string, year: number, actorId: string, reason: string, runKey?: string) {
    if (calendarId !== COMMON_CALENDAR_ID) throw new CalendarError(400, "공통 휴일 캘린더를 사용하세요.");
    const [target] = await db.select().from(holidayCalendars).where(eq(holidayCalendars.id, calendarId));
    if (!target || target.timezone !== "Asia/Seoul") throw new CalendarError(400, "서울 시간대의 캘린더를 선택하세요.");
    const collected = await fetchHolidays(year);
    return db.transaction(async tx => {
      await tx.execute(sql`lock table holiday_calendars, holidays, employee_calendar_assignments, work_schedules in share row exclusive mode`);
      const [calendar] = await tx.select().from(holidayCalendars).where(eq(holidayCalendars.id, calendarId));
      if (!calendar || calendar.timezone !== "Asia/Seoul") throw new CalendarError(409, "대상 캘린더가 변경되었습니다.");
      const existing = await tx.select().from(holidays).where(eq(holidays.calendarId, calendarId));
      const added = [], review = [];
      for (const h of collected.holidays) {
        if (existing.some(e => e.holidayDate === h.date && e.name === h.name)) continue;
        if (existing.some(e => e.holidayDate === h.date || e.name === h.name && e.holidayDate.startsWith(`${year}-`))) { review.push(h); continue; }
        const [row] = await tx.insert(holidays).values({ id: randomUUID(), calendarId, holidayDate: h.date, name: h.name, holidayType: "PUBLIC", isPaid: null, source: "HUDY" }).returning();
        existing.push(row); added.push(row);
      }
      await tx.insert(calendarChanges).values({ id: randomUUID(), actorId: actorId, kind: runKey ? "hudy.weekly.success" : "hudy.import", reason, before: [], after: { runKey, calendarId, year, raw: collected.raw, added, review } });
      return { added: added.length, review };
    });
}
