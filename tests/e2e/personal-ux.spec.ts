import { test, expect, type Page } from "@playwright/test";
import { seed, testPool, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
const pool = testPool();
test.beforeEach(async () => {
  await seed(pool); await seedAttendance(pool);
  await pool.query("update work_policies set settings='{\"correctionApproval\":\"REQUIRED\"}' where id='standard'");
  await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) values('personal-source','employee','2026-11-13','2026-11-13T09:00:12.345+09','2026-11-13T18:00:00+09',1,'standard','{}','UNRESOLVED')");
  for (const [type, time] of [["CLOCK_IN", "09:00:12.345"], ["BREAK_START", "12:00:00"], ["BREAK_END", "13:00:00"], ["CLOCK_OUT", "18:00:00"]]) {
    await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values($1,'employee','personal-source',$2,$3,'PC','ACCEPTED','{}',$1)", [type, type, `2026-11-13T${time}+09:00`]);
  }
});
test.afterAll(async () => { await pool.end(); });
async function login(page: Page) {
  await page.goto("/login"); await page.getByLabel("회사 이메일").fill("employee@example.com"); await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword); await page.getByRole("button", { name: "로그인", exact: true }).click(); await expect(page).toHaveURL(/\/me$/);
}
const historyUrl = "/me/attendance?from=2026-10-12&to=2026-11-14&date=2026-11-13&view=range";
test("근태 상세→정정 대상 전달·변경 비교·신청→조회 조건 복원", async ({ page }) => {
  await login(page); await page.goto(historyUrl);
  await expect(page.getByLabel("적용된 조회 기간")).toContainText("2026-10-12 ~ 2026-11-13");
  await expect(page.getByRole("region", { name: "기간 합계" }).getByRole("img", { name: /실근로.*, 휴게/ })).toBeVisible();
  const chart = page.getByRole("heading", { name: "날짜별 실근로" }).locator("..");
  const point = chart.getByRole("button", { name: /2026-11-13/ });
  await point.click();
  await page.getByRole("button", { name: "목록으로", exact: true }).click();
  await expect(point).toBeFocused();
  await page.getByText(/^기록 목록 ·/).click();
  await page.getByRole("button", { name: "2026-11-13 상세", exact: true }).click();
  await expect(page.getByRole("heading", { name: "2026-11-13 상세", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "목록으로", exact: true }).click();
  await expect(page.getByRole("button", { name: "2026-11-13 상세", exact: true })).toBeFocused();
  await page.getByRole("link", { name: "근태 정정 신청 · 처리 이력 →" }).click();
  await expect(page.getByLabel("근무일", { exact: true })).toHaveValue("personal-source");
  await expect(page.getByLabel("정정 시각", { exact: true }).first()).toHaveValue("2026-11-13T09:00:12.345");
  await page.getByLabel("신청 사유").fill("퇴근 시각 정정");
  await page.getByRole("button", { name: "변경 미리보기" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("변경된 기록이 없습니다");
  await expect(page.getByRole("button", { name: "정정 신청", exact: true })).toHaveCount(0);
  await page.getByLabel("정정 시각", { exact: true }).last().fill("2026-11-13T18:10");
  await page.getByRole("button", { name: "변경 미리보기" }).click();
  const preview = page.getByRole("region", { name: "정정 변경 미리보기", exact: true });
  await expect(preview.getByRole("listitem")).toHaveCount(1); await expect(preview).toContainText("퇴근"); await expect(preview).toContainText("→");
  await preview.getByRole("button", { name: "정정 신청", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "처리를 완료" })).toBeVisible();
  const saved = (await pool.query("select changes from correction_requests")).rows[0].changes;
  expect(saved).toEqual([{ operation: "UPDATE", eventId: "CLOCK_OUT", eventType: "CLOCK_OUT", occurredAt: "2026-11-13T09:10:00.000Z" }]);
  await page.getByRole("link", { name: "이전 근태 조회로 돌아가기 →" }).click();
  await expect(page.getByLabel("시작일", { exact: true })).toHaveValue("2026-10-12");
  await expect(page.getByLabel("종료일 (포함)", { exact: true })).toHaveValue("2026-11-13");
  await expect(page.getByRole("heading", { name: "2026-11-13 상세", exact: true })).toBeVisible();
});
test("제외할 기록을 식별하고 제외 시 입력을 잠그며 미리보기 변경을 다시 확인한다", async ({ page }) => {
  await login(page); await page.goto("/me/corrections?sessionId=personal-source&workDate=2026-11-13");
  await expect(page.getByLabel("근무일", { exact: true })).toHaveValue("personal-source");
  await page.getByLabel("기록 제외", { exact: true }).nth(1).check(); await page.getByLabel("기록 제외", { exact: true }).nth(2).check();
  await expect(page.getByLabel("정정 시각", { exact: true }).nth(1)).toBeDisabled();
  await page.getByLabel("신청 사유").fill("중복 휴게 제외"); await page.getByRole("button", { name: "변경 미리보기" }).click();
  const preview = page.getByRole("region", { name: "정정 변경 미리보기" });
  await expect(preview).toContainText("휴게 시작"); await expect(preview).toContainText("휴게 종료"); await expect(preview).toContainText("제외");
  await preview.getByRole("button", { name: "정정 신청", exact: true }).click();
  const requests = page.getByRole("region", { name: "정정 요청 목록" });
  await expect(requests).toContainText("휴게 시작"); await expect(requests).toContainText("휴게 종료");
});
test("사용자 지정 기간에는 월 이동을 표시하지 않고 새로고침은 적용된 조건을 유지한다", async ({ page }) => {
  await login(page); await page.goto(historyUrl);
  await expect(page.getByRole("button", { name: "다음 달", exact: true })).toHaveCount(0);
  await page.getByLabel("시작일", { exact: true }).fill("2026-10-20");
  await page.getByRole("button", { name: "다시 조회", exact: true }).click();
  await expect(page.getByLabel("적용된 조회 기간")).toContainText("2026-10-12");
  await page.getByRole("button", { name: "기간 조회" }).click();
  await expect(page.getByLabel("적용된 조회 기간")).toContainText("2026-10-20");
  await page.getByRole("button", { name: "월별 조회", exact: true }).click();
  await expect(page.getByLabel("조회 월", { exact: true })).toHaveValue("2026-10");
  await expect(page.getByLabel("적용된 조회 기간")).toContainText("2026-10-01 ~ 2026-10-31");
});
for (const width of [1440, 1024, 390, 320]) test(`개인 캘린더·근태·정정의 공통 여백과 모바일 월 전체 표시 ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await login(page);
  for (const [path, heading] of [["/me/calendar?date=2026-11-13", "근무 캘린더"], [historyUrl, "내 근태"], ["/me/corrections?sessionId=personal-source", "내 근태 정정 신청"]]) {
    await page.goto(path); const title = page.getByRole("heading", { level: 1, name: heading, exact: true }); await expect(title).toBeVisible();
    expect(Math.round((await title.boundingBox())!.x)).toBe(width < 768 ? 20 : 64);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (heading === "근무 캘린더") {
      const calendar = page.getByRole("region", { name: "월별 근무 일정" });
      await expect(calendar.getByRole("list", { name: "일정 범례" })).toBeVisible();
      await expect(calendar.getByRole("button", { name: /2026-11-\d\d 일정/ })).toHaveCount(30);
      await expect(calendar.getByRole("button", { name: "2026-11-01 일정", exact: true })).toBeVisible();
      await expect(calendar.getByRole("button", { name: "2026-11-30 일정", exact: true })).toBeVisible();
    }
    if (heading === "내 근태") {
      await expect(page.getByRole("region", { name: "기간 합계" }).getByText("실근로", { exact: true })).toBeVisible();
      await expect(page.getByText(/출근일 기준으로 집계합니다/)).toBeHidden();
      await expect(page.getByRole("button", { name: "2026-11-13 상세", exact: true })).toBeHidden();
      await expect(page.getByRole("region", { name: "날짜 상세" })).not.toContainText("NIGHT_END_UNDECIDED");
      if (width < 768) expect(await page.locator(".ws-management-table table").evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
    }
    if (heading === "내 근태 정정 신청") {
      for (const checkbox of await page.getByLabel("기록 제외", { exact: true }).all()) expect((await checkbox.boundingBox())!.width).toBe(16);
      const inputs = page.getByLabel("정정 시각", { exact: true });
      await expect(inputs).toHaveCount(4);
      for (const input of await inputs.all()) {
        expect(await input.evaluate(el => { const parent = el.closest("fieldset")!.getBoundingClientRect(); const box = el.getBoundingClientRect(); return box.x >= parent.x && box.right <= parent.right; })).toBe(true);
      }
    }
    await page.screenshot({ path: `test-results/personal-${heading}-${width}.png`, fullPage: true });
  }
});
test("정상 현황과 경고를 구분하고 미종료 기록을 해당 근무일로 연결한다", async ({ page }) => {
  await login(page); const section = page.getByRole("region", { name: "확인할 사항" });
  await expect(section).toContainText("미종료 기록이 없습니다");
  expect(await section.evaluate(el => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,calculation_version,work_policy_id,input_snapshot,status) values('missing','employee','2026-11-12','2026-11-12T09:00:00+09',1,'standard','{}','OPEN')");
  await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values('missing-in','employee','missing','CLOCK_IN','2026-11-12T09:00:00+09','PC','ACCEPTED','{}','missing-in')");
  await page.reload(); const link = section.getByRole("link", { name: /2026-11-12.*기록 확인/ }); await link.click();
  await expect(page.getByRole("heading", { name: "2026-11-12 상세", exact: true })).toBeFocused();
  await expect(page.getByRole("region", { name: "날짜 상세" })).toContainText("퇴근 기록");
});
