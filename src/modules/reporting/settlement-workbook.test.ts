import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { createSettlementWorkbook, type SettlementWorkbookData } from "./settlement-workbook";

const report: SettlementWorkbookData = {
  month: "2026-11", format: "detail", generatedAt: new Date("2026-11-19T19:00:00Z"),
  conditions: "부서(현재 소속): 운영",
  summaries: [
    { cells: ["=1+1", "운영", "미확정", 2, 480, 1200, 120, 960, 240, 80000, 0, null, null, null, null, "포괄 배정 정책 미정", null, "calculation"] },
    { cells: ["직원", "운영", "확정", 1, 480, 0, 0, 0, 0, 80000, 0, 0, 80000, -1000, 79000, "", null, "second"] },
  ],
  lines: [["=1+1", "2026-11-10", "2026-11-10 11:00:00", "2026-11-10 19:00:00", "아니오", "아니오", "예", 480, 10000, 1, 80000, 0, 0, null, 2, "calculation"]],
  adjustments: [["직원", "별도 정정", -1000, "=1+1", "관리자", "2026-11-20 04:00:00", 1, "second"]],
};

async function reopen(data: SettlementWorkbookData) {
  const xlsx = await createSettlementWorkbook(data);
  return new ExcelJS.Workbook().xlsx.load(xlsx);
}

describe("정산 Excel", () => {
  it("요약 머리글, 필터, 인쇄 제목, 행 고정과 교차 배경을 보존한다", async () => {
    const book = await reopen({ ...report, format: "summary" });
    expect(book.worksheets.map(sheet => sheet.name)).toEqual(["정산 요약"]);
    const sheet = book.worksheets[0];
    expect(sheet.getCell("A1").value).toContain("2026-11");
    expect(sheet.getCell("A2").value).toContain("Asia/Seoul");
    expect(sheet.getCell("A3").value).toBe(report.conditions);
    expect(sheet.getCell("A6").font.bold).toBe(true);
    expect(sheet.getCell("A7").fill).not.toEqual(sheet.getCell("A8").fill);
    expect(sheet.getCell("C7").font.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 6, xSplit: 1, showGridLines: false });
    expect(sheet.autoFilter).toBe("A6:R8");
    expect(sheet.pageSetup.printTitlesRow).toBe("1:6");
  });

  it("미확정과 0원을 구분하고 입력 문자열을 수식으로 저장하지 않는다", async () => {
    const book = await reopen(report);
    expect(book.worksheets.map(sheet => sheet.name)).toEqual(["정산 요약", "상세 구간", "정정 이력"]);
    const [summary, detail, adjustments] = book.worksheets;
    expect(summary.getCell("F7").value).toBe(1200);
    expect(summary.getCell("H7").value).toBe(960);
    expect(summary.getCell("I7").value).toBe(240);
    expect(summary.getCell("L7").value).toBeNull();
    expect(summary.getCell("L8").value).toBe(0);
    expect(summary.getCell("L8").numFmt).toContain('"원"');
    expect(summary.getCell("A7").type).toBe(ExcelJS.ValueType.String);
    expect(detail.getCell("P7").value).toBe(summary.getCell("R7").value);
    expect(adjustments.getCell("C7").value).toBe(-1000);
    expect(adjustments.getCell("D7").value).toBe("=1+1");
    expect(adjustments.getCell("D7").type).toBe(ExcelJS.ValueType.String);
  });
});
