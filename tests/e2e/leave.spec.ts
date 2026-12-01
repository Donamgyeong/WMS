import { expect, test, type Page } from "@playwright/test";
import { seed, testPool, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
const pool = testPool();
test.beforeEach(async () => {
  await seed(pool); await seedAttendance(pool);
  await pool.query("TRUNCATE holiday_calendars, calendar_changes, leave_records CASCADE");
  await pool.query("INSERT INTO holiday_calendars(id,name,timezone) VALUES('common-holidays','공통 휴일 캘린더','Asia/Seoul')");
  await pool.query("INSERT INTO holidays(id,calendar_id,holiday_date,name,holiday_type,source) VALUES('h1','common-holidays','2026-11-16','회사 휴일','COMPANY','MANUAL')");
});
test.afterAll(async () => { await pool.query("TRUNCATE holiday_calendars, calendar_changes, leave_records CASCADE"); await pool.end(); });
async function openLeave(page: Page, role = "admin") {
  await page.goto("/login");
  await page.getByLabel("회사 이메일").fill(`${role}@example.com`);
  await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
  await page.goto("/admin/calendar?from=2026-11-01&to=2026-12-01");
  await page.getByRole("button", { name: "휴가 등록·수정", exact: true }).click();
  return page.getByRole("dialog", { name: "휴가 등록·수정" });
}
test("연차를 기간으로 등록하면 근무일만 미리보기·저장하고 반차 시각을 자동 계산한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const dialog = await openLeave(page);
  await expect(dialog).toContainText("API 연동 전 임시");
  await dialog.getByLabel("대상 직원").selectOption("employee");
  await expect(dialog.getByText("등록된 휴가가 없습니다.")).toBeVisible();
  await dialog.getByLabel("시작일").fill("2026-11-12"); await dialog.getByLabel("종료일 (포함)").fill("2026-11-17");
  await dialog.getByLabel("사유").fill("가족 행사");
  await expect(dialog.getByLabel("대상", { exact: true })).toContainText("employee · 2026-11-12 ~ 2026-11-17");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  const preview = dialog.getByRole("region", { name: "저장 미리보기" });
  await expect(preview).toContainText("근무일 3일"); await expect(preview).toContainText("2026-11-17"); await expect(preview.getByRole("listitem")).toHaveCount(3); await expect(preview).toContainText("휴일·휴무일 3일");
  await preview.getByRole("button", { name: "등록 저장" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "저장했습니다" })).toBeVisible();
  await expect(dialog.getByRole("list", { name: "휴가 등록 내역" })).toContainText("연차 · 2026-11-12 ~ 2026-11-17 (3일)");
  expect((await pool.query("SELECT count(*)::int n FROM leave_records WHERE approved_status='APPROVED'")).rows[0].n).toBe(3);
  // 반차: 시간대에 맞춘 표준 시각을 자동 계산한다.
  await dialog.getByLabel("휴가 유형").selectOption("HALF_DAY"); await dialog.getByLabel("시간대").selectOption("PM");
  await dialog.getByLabel("날짜", { exact: true }).fill("2026-11-18"); await dialog.getByLabel("사유").fill("병원");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await expect(preview).toContainText("13:00~17:00 (정책 기준 자동 계산)");
  await preview.getByRole("button", { name: "등록 저장" }).click();
  await expect(dialog.getByRole("list", { name: "휴가 등록 내역" })).toContainText("반차(오후) · 2026-11-18 (1일 · 13:00~17:00)");
  // 시간 휴가: 2·4·6시간만 선택하고 하루에 붙여서 쓴다.
  await dialog.getByLabel("휴가 유형").selectOption("HOURLY");
  await expect(dialog.getByLabel("휴가 시간").locator("option")).toHaveText(["2시간", "4시간", "6시간"]);
  await dialog.getByLabel("휴가 시간").selectOption("6"); await dialog.getByLabel("시간대").selectOption("AM");
  await dialog.getByLabel("날짜", { exact: true }).fill("2026-11-19"); await dialog.getByLabel("사유").fill("외부 일정");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await expect(preview).toContainText("시간 휴가 6시간(오전)"); await expect(preview).toContainText("08:00~14:00 (정책 기준 자동 계산)");
  await preview.getByRole("button", { name: "등록 저장" }).click();
  await expect(dialog.getByRole("list", { name: "휴가 등록 내역" })).toContainText("시간 휴가(오전) · 2026-11-19 (1일 · 6시간 · 08:00~14:00)");
  // 같은 날 두 번째 휴가(분할 사용)는 거절하고 입력을 보존한다.
  await dialog.getByLabel("휴가 유형").selectOption("HOURLY"); await dialog.getByLabel("휴가 시간").selectOption("2"); await dialog.getByLabel("시간대").selectOption("PM");
  await dialog.getByLabel("날짜", { exact: true }).fill("2026-11-19"); await dialog.getByLabel("사유").fill("분할 시도");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await expect(dialog.getByRole("alert")).toContainText("이미 휴가가 등록된 날짜");
  await expect(dialog.getByLabel("사유")).toHaveValue("분할 시도");
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await dialog.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: "test-results/leave-mobile.png", fullPage: true });
});
test("수정·취소는 수동 등록 건만 가능하고 오류와 입력을 보존한다", async ({ page }) => {
  await pool.query("INSERT INTO leave_records(id,employee_id,leave_type,start_at,end_at,approved_status) VALUES('legacy','employee','ANNUAL','2026-11-24T00:00:00+09:00','2026-11-25T00:00:00+09:00','APPROVED')");
  const dialog = await openLeave(page);
  await dialog.getByLabel("대상 직원").selectOption("employee");
  const list = dialog.getByRole("list", { name: "휴가 등록 내역" });
  await expect(list).toContainText("기존 데이터"); await expect(list).toContainText("수동 등록 건만 수정·취소할 수 있습니다");
  await expect(list.getByRole("button", { name: "수정" })).toHaveCount(0);
  // 중복 날짜는 오류로 표시하고 입력은 유지한다.
  await dialog.getByLabel("시작일").fill("2026-11-24"); await dialog.getByLabel("종료일 (포함)").fill("2026-11-24"); await dialog.getByLabel("사유").fill("중복 시도");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await expect(dialog.getByRole("alert")).toContainText("이미 휴가가 등록된 날짜");
  await expect(dialog.getByLabel("사유")).toHaveValue("중복 시도");
  // 정상 등록 후 수정.
  await dialog.getByLabel("시작일").fill("2026-11-19"); await dialog.getByLabel("종료일 (포함)").fill("2026-11-19");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await dialog.getByRole("button", { name: "등록 저장" }).click();
  await expect(list).toContainText("2026-11-19");
  await list.getByRole("button", { name: "수정" }).click();
  await expect(dialog.getByRole("heading", { name: /휴가 수정/ })).toBeVisible();
  await dialog.getByLabel("휴가 유형").selectOption("UNPAID_LEAVE"); await dialog.getByLabel("사유").fill("무급 전환");
  await dialog.getByRole("button", { name: "계산 미리보기" }).click();
  await dialog.getByRole("button", { name: "수정 저장" }).click();
  await expect(list).toContainText("무급휴가·휴직 · 2026-11-19");
  // 취소는 사유가 필요하다.
  await list.getByRole("button", { name: "취소" }).click();
  await expect(dialog.getByRole("button", { name: "등록 취소" })).toBeDisabled();
  await dialog.getByLabel("취소 사유").fill("일정 변경");
  await dialog.getByRole("button", { name: "등록 취소" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "저장했습니다" })).toBeVisible();
  await expect(list.getByRole("button", { name: "취소" })).toHaveCount(0);
  expect((await pool.query("SELECT approved_status s FROM leave_records WHERE id<>'legacy' ORDER BY start_at")).rows.map(r => r.s)).toEqual(["CANCELLED", "CANCELLED"]);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await dialog.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
});
