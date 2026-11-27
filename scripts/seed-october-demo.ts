import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as s from "../src/db/schema";
import { COMMON_CALENDAR_ID, commonDay } from "../src/modules/calendar/common";
import { dayAfter, midnight } from "../src/modules/worktime/engine";
import { recalculateInTransaction } from "../src/modules/worktime/service";
import { verifyOctoberDemo } from "./seed-october-demo.verify";

const from = "2026-10-01";
const to = "2026-11-01";
const holiday = { holidayDate: "2026-10-16", name: "합성 창립기념일" };
const names = [
  "김하준", "이서윤", "박도윤", "최지우", "정예준", "강하린", "조시우",
  "윤서아", "장유준", "임지안", "한지호", "오서연", "신이준", "서하윤",
  "권민준", "황수아", "안현우", "송채원", "류준서", "홍나은",
];
const instant = (day: string, minutes: number) => new Date(midnight(day).getTime() + minutes * 60_000);

async function main() {
  const mode = process.argv[2];
  if (mode !== "--verify" && mode !== "--replace-local-wms") throw new Error("Specify --verify or --replace-local-wms");
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.protocol !== "postgresql:" || url.hostname !== "db" || url.port !== "5432" || url.pathname !== "/wms") {
    throw new Error("Run inside the local WMS Compose app against db:5432/wms.");
  }
  const password = process.env.WMS_DEMO_PASSWORD;
  if (!password || password.length < 12 || password.length > 128) throw new Error("Set WMS_DEMO_PASSWORD (12–128 characters).");
  const hash = await hashPassword(password);
  const pool = new Pool({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  const db = drizzle(pool, { schema: s });
  const verifiedRollback = new Error("Verified rollback");
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`set local lock_timeout = '5s'`);
      const tables = await tx.execute<{ name: string }>(sql`
        select format('%I.%I', schemaname, tablename) as name
        from pg_tables where schemaname in ('public', 'payroll') order by 1
      `);
      await tx.execute(sql`truncate table ${sql.raw(tables.rows.map(row => row.name).join(", "))} restart identity`);

      const departments = ["운영팀", "물류팀", "지원팀"].map(name => ({ id: randomUUID(), name }));
      await tx.insert(s.departments).values(departments);
      const people = [...names, "합성 관리자"].map((name, index) => {
        const admin = index === names.length;
        const number = String(index + 1).padStart(2, "0");
        return {
          id: randomUUID(), userId: randomUUID(), name, admin,
          email: admin ? "admin@wms.example" : `employee${number}@wms.example`,
          departmentId: admin ? null : departments[index % departments.length].id,
          employeeNo: admin ? "DEMO-ADMIN" : `DEMO-${number}`,
          hiredAt: from,
        };
      });
      await tx.insert(s.user).values(people.map(p => ({ id: p.userId, name: p.name, email: p.email, emailVerified: true })));
      await tx.insert(s.account).values(people.map(p => ({ id: randomUUID(), userId: p.userId, accountId: p.userId, providerId: "credential", password: hash })));
      await tx.insert(s.employees).values(people.map(p => ({ id: p.id, userId: p.userId, departmentId: p.departmentId, employeeNo: p.employeeNo, name: p.name, hiredAt: p.hiredAt, mustChangePassword: false })));
      await tx.insert(s.employeeRoles).values(people.map((p): typeof s.employeeRoles.$inferInsert => ({ employeeId: p.id, role: p.admin ? "ADMIN" : "EMPLOYEE" })));

      const policyId = randomUUID();
      const workplaceId = randomUUID();
      await tx.insert(s.workPolicies).values({ id: policyId, name: "합성 자율출근 정책", version: 1, effectiveFrom: from });
      await tx.insert(s.employeePolicyAssignments).values(people.map(p => ({ id: randomUUID(), employeeId: p.id, workPolicyId: policyId, effectiveFrom: from })));
      await tx.insert(s.compensationContracts).values(people.filter(p => !p.admin).map((p, index) => ({
        id: randomUUID(), employeeId: p.id, effectiveFrom: from, baseSalary: String(2_800_000 + index * 50_000), overtimeHourlyRate: String(20_000 + index * 500),
      })));
      await tx.insert(s.workplaces).values({ id: workplaceId, name: "합성 서울 근무지", latitude: "37.5665", longitude: "126.9780", gpsRadiusMeters: 100 });
      await tx.insert(s.workplaceIpRanges).values({ id: randomUUID(), workplaceId, ipNetwork: "192.0.2.0/24" });
      await tx.insert(s.holidayCalendars).values({ id: COMMON_CALENDAR_ID, name: "공통 휴일 캘린더", timezone: "Asia/Seoul" });
      await tx.insert(s.holidays).values({ id: randomUUID(), calendarId: COMMON_CALENDAR_ID, ...holiday, holidayType: "COMPANY", source: "MANUAL" });

      const sessions: (typeof s.workSessions.$inferInsert)[] = [];
      const events: (typeof s.attendanceEvents.$inferInsert)[] = [];
      const leaves: (typeof s.leaveRecords.$inferInsert)[] = [];
      for (const [index, person] of people.filter(p => !p.admin).entries()) {
        for (let date = from; date < to; date = dayAfter(date)) {
          const day = Number(date.slice(-2));
          const dayType = commonDay(date, [holiday]);
          if (dayType !== "WORKDAY" && (index + day) % 11 !== 0) continue;

          const scenario = dayType === "WORKDAY" ? (day + index * 3) % 23 : -1;
          if (scenario === 4) continue;
          const halfDay = scenario === 7;
          const missing = day >= 26 && scenario === 6;
          if (scenario === 5 || halfDay) {
            leaves.push({ id: randomUUID(), employeeId: person.id, leaveType: halfDay ? "HALF_DAY" : "ANNUAL",
              startAt: instant(date, halfDay ? 13 * 60 : 0), endAt: midnight(dayAfter(date)), approvedStatus: "APPROVED" });
            if (!halfDay) continue;
          }
          const start = halfDay ? 9 * 60 : scenario === 8 ? 10 * 60 + 20 : 8 * 60 + ((day + index) % 9) * 15;
          const breakMinutes = halfDay || scenario === 10 ? 0 : scenario === 9 ? 30 : 60;
          const actual = halfDay ? 240 : dayType !== "WORKDAY" ? 300 : scenario === 0 ? 385 : scenario === 1 ? 600 : scenario === 2 ? 22 * 60 + 45 - start - breakMinutes : scenario === 3 ? 24 * 60 + 40 - start - breakMinutes : 480;
          const end = start + actual + breakMinutes;
          const sessionId = randomUUID();
          sessions.push({
            id: sessionId, employeeId: person.id, workDate: date, clockInAt: instant(date, start),
            clockOutAt: missing ? null : instant(date, end),
            actualWorkMinutes: missing ? null : String(actual), breakMinutes: missing || halfDay ? null : String(breakMinutes),
            requiredWorkMinutes: dayType === "WORKDAY" ? (halfDay ? "240" : "480") : "0",
            calculationVersion: 1, workPolicyId: policyId, status: missing ? "INCOMPLETE" : "UNRESOLVED",
            inputSnapshot: { synthetic: true },
          });
          const add = (eventType: typeof s.attendanceEvents.$inferInsert.eventType, minute: number, accepted = true) => {
            const occurredAt = instant(date, minute);
            const source = (day + index) % 2 ? "PC" : "MOBILE";
            events.push({
              id: randomUUID(), employeeId: person.id, workSessionId: accepted ? sessionId : null,
              eventType, occurredAt, recordedAt: occurredAt, source, workplaceId,
              verificationStatus: accepted ? "ACCEPTED" : "REJECTED",
              verificationEvidence: { synthetic: true, method: source === "PC" ? "IP" : "GPS" },
              requestId: randomUUID(),
            });
          };
          if (scenario === 11) add("CLOCK_IN", start - 5, false);
          add("CLOCK_IN", start);
          if (breakMinutes) {
            add("BREAK_START", start + 180);
            add("BREAK_END", start + 180 + breakMinutes);
          }
          if (!missing) add("CLOCK_OUT", end);
        }
      }
      await tx.insert(s.workSessions).values(sessions);
      await tx.insert(s.attendanceEvents).values(events);
      await tx.insert(s.leaveRecords).values(leaves);
      for (const person of people.filter(p => !p.admin)) {
        const missing = sessions.find(row => row.employeeId === person.id && row.status === "INCOMPLETE");
        await recalculateInTransaction(tx, person.id, { from, to: missing?.workDate ?? to });
        if (missing) await recalculateInTransaction(tx, person.id, { from: dayAfter(missing.workDate), to });
      }
      const result = await verifyOctoberDemo(tx, password);
      console.log(JSON.stringify({ mode, ...result }));
      if (mode === "--verify") throw verifiedRollback;
    });
  } catch (error) {
    if (error !== verifiedRollback) throw error;
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? (error.cause ?? error.message) : error);
  process.exitCode = 1;
});
