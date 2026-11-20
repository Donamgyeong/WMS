import { test, expect } from "@playwright/test";
import ExcelJS from "exceljs";
import { testPool, initialPassword } from "../fixtures";
import { seedPayroll } from "../payroll-fixtures";

const pool = testPool();
test.beforeEach(async () => { await seedPayroll(pool); });
test.afterAll(async () => { await pool.end(); });

for (const width of [1440, 1024, 390, 320]) {
  test(`${width}px 정산 Excel 적용 조건과 상세 선택을 유지한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    await page.getByLabel("회사 이메일").fill("admin@example.com");
    await page.getByLabel("비밀번호", { exact: true }).fill(initialPassword);
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(page).toHaveURL(/\/me$/);
    const calculation = await page.request.post("/api/admin/payroll/calculations", {
      headers: { Origin: "http://localhost:3002" }, data: { employeeId: "employee", month: "2026-11" },
    });
    expect(calculation.ok()).toBe(true);
    await page.goto("/admin/settlements");
    const filters = page.getByRole("region", { name: "조회 조건" });
    await filters.getByLabel("정산월", { exact: true }).fill("2026-11");
    await filters.getByLabel("이름·내용 검색").fill("employee");
    await filters.getByLabel("상태", { exact: true }).selectOption("CALCULATED");
    await filters.getByRole("button", { name: "월 조회", exact: true }).click();

    const list = page.getByRole("region", { name: "정산 목록 · 직원별 최신 버전", exact: true });
    const button = list.getByRole("button", { name: "상세 구간 Excel" });
    await expect(button).toBeEnabled();
    await list.getByRole("button", { name: /정산 선택/ }).click();
    const detail = page.getByRole("region", { name: "선택 기록 상세" });
    await expect(detail.getByRole("region", { name: "계산 근거", exact: true })).toBeVisible();
    await filters.getByLabel("이름·내용 검색").fill("미적용 조건");
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    expect(download.suggestedFilename()).toBe("정산_상세구간_2026-11.xlsx");
    const workbook = await new ExcelJS.Workbook().xlsx.readFile((await download.path())!);
    expect(workbook.worksheets[0].getCell("A3").value).toContain("검색: employee");
    expect(workbook.worksheets[0].getCell("C7").value).toBe("계산 완료");
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "상세 닫기 · 목록으로", exact: true }).click();
    await expect(list.getByText("110000원", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await filters.getByRole("button", { name: "월 조회", exact: true }).click();
    await expect(list.getByText("조회 결과가 없습니다.")).toBeVisible();
    await expect(button).toBeDisabled();
  });
}
