import "server-only";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
import { importHudy } from "./service";

// Most recent Monday 03:00 Asia/Seoul, including recovery after downtime.
export function weeklySlot(now: Date) {
  const local = new Date(now.getTime() + 9 * 3600000);
  const day = local.getUTCDay();
  const slot = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - (day + 6) % 7, 3));
  if (local < slot) slot.setUTCDate(slot.getUTCDate() - 7);
  return { key: slot.toISOString().slice(0, 10), year: local.getUTCFullYear() };
}
export async function syncWeekly(pool: Pool, calendarId = COMMON_CALENDAR_ID, now = new Date()) {
  if (!calendarId.trim() || !process.env.HUDY_API_KEY?.trim()) throw new Error("HUDY_API_KEY is required");
  const connection = await pool.connect();
  let locked = false;
  try {
    // Session lock remains held across HTTP calls without a long DB transaction.
    const result = await connection.query("select pg_try_advisory_lock(hashtext($1)::bigint) as locked", [`hudy.weekly:${calendarId}`]);
    locked = result.rows[0].locked;
    if (!locked) return;
    const slot = weeklySlot(now);
    const db = drizzle(connection, { schema });
    for (const year of [slot.year, slot.year + 1]) {
      const runKey = `${slot.key}:${calendarId}:${year}`;
      const { rows } = await connection.query("select kind, created_at from calendar_changes where kind in ('hudy.weekly.success','hudy.weekly.failure') and after->>'runKey'=$1 order by created_at desc limit 1", [runKey]);
      if (rows[0]?.kind === "hudy.weekly.success" || rows[0] && now.getTime() - new Date(rows[0].created_at).getTime() < 86400000) continue;
      try {
        const outcome = await importHudy(db, calendarId, year, "HUDY_SCHEDULER", "주간 공휴일 자동 수집", runKey);
        console.info(`HuDy weekly ${year}: added=${outcome.added}, review=${outcome.review.length}`);
      } catch {
        await connection.query("insert into calendar_changes(id,actor_id,kind,reason,before,after) values($1,'HUDY_SCHEDULER','hudy.weekly.failure','주간 공휴일 수집 실패','[]'::jsonb,$2::jsonb)", [randomUUID(), JSON.stringify({ runKey, calendarId, year, message: "수집 실패. 기존 데이터 유지. 24시간 후 재시도." })]);
        console.error(`HuDy weekly ${year}: failed; retry after 24h`);
      }
    }
  } finally {
    try {
      if (locked) await connection.query("select pg_advisory_unlock(hashtext($1)::bigint)", [`hudy.weekly:${calendarId}`]);
    } finally { connection.release(); }
  }
}
