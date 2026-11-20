import { test, expect, type Page } from "@playwright/test";
import { seed, testPool, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
const pool = testPool();
test.beforeEach(async () => { await seed(pool); await seedAttendance(pool); });
test.afterAll(async () => { await pool.end(); });
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("회사 이메일").fill("admin@example.com");
  await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
}
async function attendance() {
  for (const employee of ["employee", "manager"]) {
    await pool.query("insert into work_sessions(id,employee_id,work_date,clock_in_at,clock_out_at,calculation_version,work_policy_id,input_snapshot,status) values($1,$2,'2026-11-12','2026-11-12T09:00:00+09','2026-11-12T18:00:00+09',1,'standard','{}','UNRESOLVED')", [`session-${employee}`, employee]);
    for (const [type, time] of [["CLOCK_IN", "09:00"], ["BREAK_START", "12:00"], ["BREAK_END", "13:00"], ["CLOCK_OUT", "18:00"]]) {
      const id = `${employee}-${type}`;
      await pool.query("insert into attendance_events(id,employee_id,work_session_id,event_type,occurred_at,source,verification_status,verification_evidence,request_id) values($1,$2,$3,$4,$5,'PC','ACCEPTED','{}',$1)", [id, employee, `session-${employee}`, type, `2026-11-12T${time}:00+09`]);
    }
  }
}
test("검색·상태 적용 후에도 상세 근거를 유지하고 목록으로 복귀한다", async ({ page }) => {
  await attendance(); await login(page); await page.goto("/admin/attendance");
  const records = page.getByRole("region", { name: "근무일별 기록", exact: true });
  await expect(records.getByRole("row")).toHaveCount(3);
  await page.getByLabel("이름·내용 검색", { exact: true }).fill("employee");
  await page.getByLabel("상태", { exact: true }).selectOption("FINISHED");
  await expect(records.getByRole("row")).toHaveCount(3); // Draft filters do not change the list.
  await page.getByRole("button", { name: "기간 조회", exact: true }).click();
  await expect(records.getByRole("row")).toHaveCount(2);
  await records.getByRole("button", { name: /employee.*선택/ }).click();
  const events = page.getByRole("region", { name: "원본 이벤트", exact: true });
  await expect(events.getByRole("row")).toHaveCount(5);
  await expect(events).toContainText("출근");
  await expect(page.getByLabel("직원", { exact: true })).toHaveValue("");
  await expect(records.getByRole("row")).toHaveCount(2);
  await page.getByRole("button", { name: "상세 닫기 · 목록으로" }).click();
  await expect(events).toHaveCount(0);
  await expect(records.getByRole("row")).toHaveCount(2);
  await expect(page.getByLabel("이름·내용 검색", { exact: true })).toHaveValue("employee");
});
test("상세 열기·닫기는 목록 페이지를 보존하고 새 조건 적용은 첫 페이지로 돌아간다", async ({ page }) => {
  await attendance(); await login(page);
  await page.route("**/api/admin/management/admin-attendance?*", async route => {
    if (new URL(route.request().url()).searchParams.has("workDate")) return route.continue();
    const response = await route.fetch(); const data = await response.json();
    const section = data.sections.find((s: { title: string }) => s.title === "근무일별 기록");
    const row = section.rows.find((r: { employeeId: string }) => r.employeeId === "employee");
    section.rows = Array.from({ length: 35 }, (_, i) => ({ ...row, id: `row-${i}` }));
    await route.fulfill({ json: data });
  });
  await page.goto("/admin/attendance");
  const records = page.getByRole("region", { name: "근무일별 기록", exact: true });
  await records.getByRole("button", { name: "다음", exact: true }).click();
  await expect(records).toContainText("2/2 페이지");
  await records.getByRole("button", { name: /employee.*선택/ }).first().click();
  await expect(page.getByRole("region", { name: "원본 이벤트", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "상세 닫기 · 목록으로" }).click();
  await expect(records).toContainText("2/2 페이지");
  await page.getByRole("button", { name: "기간 조회", exact: true }).click();
  await expect(records).toContainText("1/2 페이지");
  await page.unrouteAll({ behavior: "wait" });
});
test("화면 목적에 맞는 필터와 계산 대상을 사용하고 새로고침이 편집 입력을 보존한다", async ({ page }) => {
  await login(page); await page.goto("/admin/settings");
  await expect(page.getByLabel("시작일", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "근무 정책", exact: true }).getByRole("button", { name: /새 버전 만들기/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "정책 적용 이력", exact: true }).getByRole("button", { name: /재배정/ }).first()).toBeVisible();
  await page.goto("/admin/contracts?employeeId=employee");
  await expect(page.getByLabel("기준일", { exact: true })).toBeVisible();
  await expect(page.getByLabel("종료일", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "계약 등록·새 버전 생성", exact: true }).click();
  const contract = page.getByRole("dialog");
  await expect(contract.getByLabel("대상 직원")).toHaveValue("employee");
  await contract.getByRole("button", { name: "닫기", exact: true }).click();
  await page.goto("/admin/settlements?employeeId=employee");
  await page.getByLabel("정산월", { exact: true }).fill("2026-10");
  await page.getByRole("button", { name: "월 조회", exact: true }).click();
  await expect(page.getByLabel("적용된 조회 조건")).toContainText("2026-10");
  await page.getByRole("button", { name: "월 임금 계산", exact: true }).click();
  const calculation = page.getByRole("dialog");
  await expect(calculation.getByLabel("계산 직원")).toHaveValue("employee");
  await expect(calculation.getByLabel("정산월", { exact: true })).toHaveValue("2026-10");
  await calculation.getByLabel("정산월", { exact: true }).fill("2026-09");
  await calculation.getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("button", { name: "적용 조건 새로고침" }).click();
  await expect(page.getByText("조회 중입니다.", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "월 임금 계산", exact: true }).click();
  await expect(calculation.getByLabel("정산월", { exact: true })).toHaveValue("2026-09");
});
for (const width of [1440, 1024, 390, 320]) test(`관리자 공통 메뉴·정책 그룹·편집 모달 ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await login(page); await page.goto("/admin/settings");
  await expect(page.getByRole("navigation", { name: "임금·정산 하위 메뉴" })).toHaveCount(0);
  await page.getByRole("region", { name: "근무 정책", exact: true }).getByRole("button", { name: /새 버전 만들기/ }).click();
  const dialog = page.getByRole("dialog");
  for (const title of ["기본 근무·반차", "임금·연장·야간", "휴일", "승인·정정·주간 관리"]) await expect(dialog.getByRole("group", { name: title, exact: true })).toBeVisible();
  const box = await dialog.boundingBox(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape"); await expect(dialog).not.toBeVisible();
  if (width < 768) {
    const table = page.getByRole("region", { name: "근무 정책", exact: true }).locator("table");
    expect(await table.evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
    const cell = table.locator("td").first();
    await expect(cell).toHaveAttribute("data-label", "정책");
    expect(await cell.evaluate(el => getComputedStyle(el, "::before").content)).toBe('"정책"');
  }
});
test("조회 실패·빈 결과를 구분하고 재시도할 수 있다", async ({ page }) => {
  await login(page);
  await page.route("**/api/admin/management/admin-organization?*", route => route.fulfill({ status: 503, json: { error: "일시적인 조회 오류" } }));
  await page.goto("/admin/organization"); await expect(page.getByRole("main").getByRole("alert")).toContainText("일시적인 조회 오류");
  await page.unroute("**/api/admin/management/admin-organization?*");
  await page.getByRole("button", { name: "적용 조건 새로고침" }).click();
  await page.getByLabel("이름·내용 검색", { exact: true }).fill("없는 직원");
  await page.getByRole("button", { name: "조회", exact: true }).click();
  await expect(page.getByRole("region", { name: "직원 목록", exact: true })).toContainText("조회 결과가 없습니다.");
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
});

test("주간 기준을 초과한 직원만 경고색으로 표시하고 부서 인원에서 목록으로 이동한다", async ({ page }) => {
  await login(page);
  await page.route("**/api/admin/dashboard", async route => {
    const response = await route.fetch();
    const dashboard = await response.json();
    for (const person of dashboard.employees) {
      person.weekMinutes = person.id === "employee" ? 3250 : 3120;
      person.provisional = person.id === "employee";
    }
    await route.fulfill({ json: dashboard });
  });
  await page.goto("/admin");
  const weekly = page.getByRole("heading", { name: "직원별 주간 실근로" }).locator("..");
  const warning = weekly.getByRole("link", { name: /employee.*잠정.*2시간 10분 초과/ });
  await expect(warning.locator("i")).toHaveCSS("background-color", "rgb(172, 55, 43)");
  await expect(weekly.getByRole("link", { name: /manager/ }).locator("i")).toHaveCSS("background-color", "rgb(70, 95, 146)");
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(warning).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole("region", { name: "부서별 오늘 현황" }).getByRole("button", { name: /개발 근무 중/ }).click();
  await expect(page.getByLabel("목록 상태")).toHaveValue("WORKING");
  await expect(page.getByRole("heading", { name: "전체 직원 근무 현황" })).toBeFocused();
});

test("달력은 조회 대상의 승인 휴가 인원을 중복 없이 표시한다", async ({ page }) => {
  await login(page);
  await page.route("**/api/admin/management/admin-calendar?*", async route => {
    const data = await (await route.fetch()).json();
    data.from = "2026-11-01"; data.to = "2026-12-01";
    data.sections.find((s: {title: string}) => s.title === "휴가·반차").rows =
      [["employee", "APPROVED"], ["employee", "APPROVED"], ["manager", "PENDING"]].map(([employeeId, status], i) => ({
        id: String(i), employeeId, cells: [employeeId, "HALF_DAY", "", "", status], dates: { from: "2026-11-02T09:00:00+09:00", to: "2026-11-02T13:00:00+09:00" }
      }));
    await route.fulfill({ json: data });
  });
  await page.goto("/admin/calendar");
  const day = page.getByRole("button", { name: /^2026-11-02 / });
  await expect(day).toContainText("승인 휴가·반차 1명");
  await page.getByLabel("직원", { exact: true }).selectOption("manager");
  await page.getByRole("button", { name: "기간 조회" }).click();
  await expect(day).not.toContainText("휴가·반차");
  await page.unrouteAll({ behavior: "wait" });
});

test("선택 주를 차트와 직원 목록, 상세 링크에 함께 적용한다", async ({ page }) => {
  await attendance(); await login(page); await page.goto("/admin");
  const nav = page.getByRole("navigation", { name: "조회 주 이동" });
  const today = await (await page.request.get("/api/admin/dashboard")).json();
  const shift = (days: number) => new Date(Date.parse(today.from) + days * 86400000).toISOString().slice(0, 10);
  const list = page.getByRole("region", { name: "직원별 근무 현황" });
  const chart = page.getByRole("heading", { name: "직원별 주간 실근로" }).locator("..");
  for (const [name, offset] of [["이전 주", -7], ["다음 주", 0], ["다음 주", 7], ["이번 주", 0]] as const) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(nav).toContainText(shift(offset));
    await expect(list).toContainText(shift(offset) + "~" + shift(offset + 6));
    await expect(chart.getByRole("link", { name: /employee/ })).toHaveAttribute("href", new RegExp("from=" + shift(offset) + "&to=" + shift(offset + 7)));
  }
});
