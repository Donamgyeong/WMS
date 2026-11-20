import { test, expect, type Page } from "@playwright/test";
import { testPool, seed, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
const pool = testPool();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const after = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
test.beforeEach(async () => { await seed(pool); await seedAttendance(pool); await pool.query("TRUNCATE holiday_calendars, calendar_changes CASCADE"); await pool.query("insert into holiday_calendars(id,name,timezone) values('common-holidays','공통 휴일','Asia/Seoul')"); });
test.afterAll(async () => { await pool.end(); });
async function login(page: Page, role = "admin") {
  await page.goto("/login"); await page.getByLabel("회사 이메일").fill(`${role}@example.com`); await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword); await page.getByRole("button", { name: "로그인", exact: true }).click(); await expect(page).toHaveURL(/\/me$/);
}
test("관리자 일정 등록·미리보기·저장, 개인 일정 반영과 상세", async ({ page }) => {
  await login(page);
  await page.goto("/admin/calendar");
  await page.getByRole("button", { name: new RegExp("^" + today + " ") }).click();
  await page.getByRole("button", { name: "공통 휴일 등록·변경", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "공통 휴일 등록·변경" });
  await expect(editor.getByLabel("휴일 날짜")).toHaveValue(today);
  await editor.getByLabel("이름", { exact: true }).fill("회사 기념일");
  await editor.getByLabel("변경 사유").fill("휴일 등록");
  await editor.getByRole("button", { name: "변경 미리보기" }).click();
  await expect(editor.getByRole("region", { name: "변경 미리보기" })).toContainText("회사 기념일");
  await editor.getByRole("button", { name: "변경 저장" }).click();
  await expect(editor.getByRole("status")).toContainText("저장했습니다");
  await page.screenshot({ path: "/tmp/wms-calendar-admin.png", fullPage: true });
  for (const width of [1024, 390, 320]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); }
  await page.screenshot({ path: "/tmp/wms-calendar-admin-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.context().clearCookies(); await login(page, "employee");
  await page.getByRole("link", { name: "근무 캘린더", exact: true }).click();
  await expect(page.getByRole("button", { name: `${today} 일정`, exact: true })).toContainText("회사 기념일");
  await page.getByRole("button", { name: `${today} 일정`, exact: true }).click();
  await expect(page.getByRole("region", { name: "날짜 상세" })).toContainText("근무 예정 없음");
  await page.screenshot({ path: "/tmp/wms-calendar-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "이전 달", exact: true }).click();
  await expect(page.getByRole("region", { name: "월별 근무 일정" })).not.toContainText("회사 기념일");
  await page.getByRole("button", { name: "오늘", exact: true }).click();
  await expect(page.getByRole("button", { name: `${today} 일정`, exact: true })).toContainText("회사 기념일");
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole("button", { name: `${today} 일정`, exact: true })).toBeVisible();
  }
  await page.screenshot({ path: "/tmp/wms-calendar-mobile.png", fullPage: true });
  await page.getByRole("link", { name: "내 근태", exact: true }).click(); await expect(page.getByRole("region", { name: "날짜 상세" }).getByText("근태 기록이 없습니다.")).toBeVisible();
});
test("일정 API의 역할·본인 범위·출처·잘못된 입력 차단", async ({ page }) => {
  expect((await page.request.get(`/api/me/calendar?from=${today}&to=${after}`)).status()).toBe(401);
  await login(page);
  const config = await (await page.request.get("/api/admin/calendar")).json();
  expect((await page.request.post("/api/admin/calendar", {headers: {origin: "http://localhost:3002"}, data: {kind:"schedule", revision: config.revision, reason:"개인 일정 제한 확인", employeeIds:["admin"], from:today, to:after, dayType:"WORKDAY", requiredWorkMinutes:480, isWorkScheduled:true}})).status()).toBe(400);
  expect((await page.request.post("/api/admin/calendar", { headers: { origin: "https://evil.example" }, data: {} })).status()).toBe(403);
  expect((await page.request.post("/api/admin/calendar", { headers: { origin: "http://localhost:3002" }, data: { kind: "holiday" } })).status()).toBe(400);
  await page.context().clearCookies(); await login(page, "employee");
  expect((await page.request.get("/api/admin/calendar")).status()).toBe(403);
  expect((await page.request.post("/api/admin/calendar", { data: {} })).status()).toBe(403);
  expect((await page.request.get(`/api/me/calendar?from=${today}&to=${after}&employeeId=admin`)).status()).toBe(400);
  expect((await page.request.get(`/api/me/attendance?from=${today}&to=${after}&employeeId=admin`)).status()).toBe(400);
  expect((await page.request.get(`/api/me/calendar?from=${today}&from=${today}&to=${after}`)).status()).toBe(400);
  const own = await page.request.get(`/api/me/calendar?from=${today}&to=${after}`); expect(own.headers()["cache-control"]).toBe("no-store"); expect((await own.json()).schedules).toMatchObject([{ employeeId: "employee", workDate: today }]);
  expect((await page.request.get("/api/me/estimate?employeeId=admin")).status()).toBe(400);
});
test("개인 근태 원본·정정 이동과 예상 퇴근", async ({ page }) => {
  const now = new Date(), earlier = new Date(now.getTime() - 60000).toISOString();
  await pool.query("insert into work_schedules(id,employee_id,work_date,day_type,is_work_scheduled,required_work_minutes) values('today','employee',$1,'WORKDAY',true,480)", [today]);
  await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,calculation_version,work_policy_id,input_snapshot,status) values('own','employee',$1,$2,1,'standard','{}','OPEN')", [today, earlier]);
  await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('in','employee','own','CLOCK_IN',$1,'PC','ACCEPTED','{\"ip\":\"secret-evidence\"}','in')", [earlier]);
  await login(page, "employee");
  await expect(page.getByRole("region", { name: "예상 퇴근" })).toBeVisible();
  await page.getByRole("link", { name: "내 근태", exact: true }).click();
  const detail = page.getByRole("region", { name: "날짜 상세" });
  await expect(detail).toContainText("진행 중 · 잠정 집계");
  await expect(detail.getByRole("heading", { name: "근무 타임라인" })).toBeVisible();
  await expect(detail.locator("time")).toHaveAttribute("datetime", earlier);
  await expect(detail.getByText("계산 버전 1")).toBeHidden();
  await page.getByText("원본 이벤트", { exact: true }).click(); await expect(page.getByRole("region", { name: "날짜 상세" })).toContainText("출근");
  expect(await page.getByRole("region", { name: "날짜 상세" }).textContent()).not.toContain("secret-evidence");
  for (const width of [1440, 390, 320]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); }
  await page.getByRole("link", { name: "근태 정정 신청 · 처리 이력 →" }).click(); await expect(page).toHaveURL(/\/me\/corrections\?/);
});

test("예상 퇴근은 시각과 진행률을 표시하고 산정 설명을 접어 둔다", async ({ page }) => {
  await page.route("**/api/me/estimate", route => route.fulfill({ json: {
    at: "2026-11-19T16:30:00+09:00", asOf: "2026-11-19T12:00:00+09:00",
    target: 480, remaining: 240, additionalBreak: 30, state: "WORKING",
    isWorkScheduled: true, reason: "추가 휴게를 반영했습니다.",
  } }));
  await login(page, "employee");
  const panel = page.getByRole("region", { name: "예상 퇴근" });
  await expect(panel.locator("time")).toHaveText("16:30");
  await expect(panel.getByRole("progressbar")).toHaveAttribute("value", "240");
  await expect(panel.getByText("추가 휴게를 반영했습니다.")).toBeHidden();
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await panel.getByText("산정 기준", { exact: true }).click();
  await expect(panel.getByText("추가 휴게를 반영했습니다.")).toBeVisible();
});
