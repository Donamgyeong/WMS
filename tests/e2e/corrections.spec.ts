import { test, expect } from "@playwright/test";
import { testPool, seed, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
const pool = testPool();
test.beforeEach(async () => {
  await seed(pool); await seedAttendance(pool);
  await pool.query("update work_policies set settings='{\"correctionApproval\":\"REQUIRED\"}' where id='standard'");
  await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,calculation_version,work_policy_id,input_snapshot,status) values('source','employee','2026-11-13','2026-11-13T09:00:00+09:00',1,'standard','{}','OPEN')");
  await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('in','employee','source','CLOCK_IN','2026-11-13T09:00:00+09:00','PC','ACCEPTED','{}','original-in')");
});
test.afterAll(async () => { await pool.end(); });
async function login(page: import("@playwright/test").Page, who: string) {
  await page.goto("/login"); await page.getByLabel("회사 이메일").fill(`${who}@example.com`); await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword); await page.getByRole("button", { name: "로그인", exact: true }).click(); await expect(page).toHaveURL(/\/me$/);
  await page.getByRole("link", { name: "정정 · 알림", exact: true }).click();
}
for (const decision of ["승인", "반려"]) test(`모바일 정정 신청 → 관리자 ${decision} → 결과 알림`, async ({ browser }) => {
  const employee = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const admin = await browser.newContext();
  try {
    const page = await employee.newPage(); await login(page, "employee");
    await expect(page.getByRole("navigation", { name: "직원 메뉴", exact: true }).getByRole("link", { name: "정정 · 알림", exact: true })).toHaveAttribute("aria-current", "page");
    expect((await page.request.get("/api/admin/attendance/corrections")).status()).toBe(403);
    await page.getByLabel("근무일", { exact: true }).selectOption("source");
    await page.getByRole("button", { name: "누락 기록 추가" }).click();
    await page.getByLabel("정정 시각", { exact: true }).nth(1).fill("2026-11-13T18:00");
    await page.getByLabel("신청 사유").fill("퇴근 누락 보완"); await page.getByRole("button", { name: "변경 미리보기", exact: true }).click();
    await expect(page.getByRole("region", { name: "정정 변경 미리보기" })).toContainText("퇴근");
    await page.getByRole("button", { name: "정정 신청", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("처리를 완료");
    const managerPage = await admin.newPage(); await login(managerPage, "admin");
    await expect(managerPage.getByRole("heading", { name: "내 근태 정정 신청", exact: true }).first()).toBeVisible();
    await expect(managerPage.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
    await expect(managerPage.getByRole("region", { name: "정정 요청 목록" })).not.toContainText("퇴근 누락 보완");
    await managerPage.goto("/admin");
    await managerPage.getByRole("navigation", { name: "관리자 메뉴", exact: true }).getByRole("link", { name: "정정 승인", exact: true }).click();
    await expect(managerPage).toHaveURL(/\/admin\/corrections$/);
    const menu = managerPage.getByRole("navigation", { name: "관리자 메뉴", exact: true });
    await expect(menu.getByRole("link", { name: "정정 승인", exact: true })).toHaveAttribute("aria-current", "page");
    expect(await menu.getByRole("link", { name: "정정 승인", exact: true }).evaluate(el => getComputedStyle(el).fontSize)).toBe(await menu.getByRole("link", { name: "근태 관리", exact: true }).evaluate(el => getComputedStyle(el).fontSize));
    await expect(managerPage.getByRole("button", { name: "정정 신청", exact: true })).toHaveCount(0);
    for (const width of [1440, 1024, 390, 320]) {
      await managerPage.setViewportSize({ width, height: 900 });
      expect(await managerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await managerPage.screenshot({ path: `test-results/correction-admin-${decision}-mobile.png`, fullPage: true });
    await expect(managerPage.getByRole("region", { name: "승인 알림", exact: true })).toContainText("근태 정정 승인 요청");
    await managerPage.getByLabel(/처리 사유/).fill("원본 확인 완료"); await managerPage.getByRole("button", { name: decision, exact: true }).click();
    await expect(managerPage.getByRole("status")).toContainText("처리를 완료");
    await page.reload(); await expect(page.getByRole("region", { name: "승인 알림", exact: true })).toContainText(decision === "승인" ? "승인되어" : "반려되었습니다");
    await page.getByRole("button", { name: "읽음 처리" }).click(); await expect(page.getByRole("region", { name: "승인 알림", exact: true })).toContainText("미읽음 0건");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/correction-${decision}-mobile.png`, fullPage: true });
    expect((await pool.query("select * from work_sessions where calculation_version>1")).rowCount).toBe(decision === "승인" ? 1 : 0);
  } finally { await employee.close(); await admin.close(); }
});
