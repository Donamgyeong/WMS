import ExcelJS from "exceljs";
import { dateTime } from "@/modules/dashboard/domain";

export type ReportCell = string | number | null;
type Column = { title: string; width: number; format?: string };
export type SettlementWorkbookData = {
  month: string;
  format: "summary" | "detail";
  generatedAt: Date;
  conditions: string;
  summaries: { cells: ReportCell[] }[];
  lines: ReportCell[][];
  adjustments: ReportCell[][];
};
const amount = '#,##0.##########"원";[Red](#,##0.##########"원");0"원"';
const integerAmount = '#,##0"원";[Red](#,##0"원");0"원"';
const minutes = "#,##0.####";
const col = (title: string, width: number, format?: string): Column => ({ title, width, format });
const summary = [
  col("직원", 16), col("부서", 20), col("정산 상태", 15), col("버전", 8),
  ...["일반 근로", "실제 연장", "야간 연장", "포괄 포함", "추가 대상"].map(label => col(`${label} (분)`, 15, minutes)),
  ...["일반 임금", "고정수당", "추가 지급액", "세전 근로 산정액", "누적 별도 정정액", "정정 반영 합계"].map(label => col(label, 21, amount)),
  col("미확정 사유", 48), col("근무·휴게 경고", 48), col("계산 ID", 39),
];
const detail = [
  col("직원", 16), col("근무일", 14), col("시작 시각", 22), col("종료 시각", 22),
  col("연장", 11), col("야간", 11), col("휴일", 11), col("근로시간 (분)", 17, minutes),
  col("시급", 17, amount), col("배율", 11, "0.####"), col("총 산출액", 19, amount),
  col("포괄 포함 (분)", 17, minutes), col("추가 대상 (분)", 17, minutes),
  col("포괄 제외 구간액", 23, amount), col("버전", 8), col("계산 ID", 39),
];
const adjustments = [
  col("직원", 16), col("구분", 17), col("정정액", 20, amount), col("사유", 54),
  col("처리자", 23), col("기록 시각", 23), col("버전", 8), col("계산 ID", 39),
];

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const headerRow = 6;

export async function createSettlementWorkbook(data: SettlementWorkbookData) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WMS";
  workbook.created = data.generatedAt;
  const generated = dateTime(data.generatedAt);

  function addTable(name: string, columns: Column[], tableRows: ReportCell[][], notes: string) {
    const sheet = workbook.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: headerRow, xSplit: 1, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: name === "정정 이력" ? 1 : 2, fitToHeight: 0, printTitlesRow: "1:6", printTitlesColumn: "A:A" },
    });
    sheet.columns = columns.map(column => ({ width: column.width, style: { numFmt: column.format } }));
    sheet.properties.defaultRowHeight = 20;
    const banners = [
      `${data.month}  |  ${name}`,
      `생성 ${generated}  ·  Asia/Seoul  ·  양식 v1  ·  ${tableRows.length.toLocaleString("ko-KR")}건`,
      data.conditions,
      notes,
    ];
    banners.forEach((value, index) => {
      const row = index + 1;
      sheet.mergeCells(row, 1, row, Math.min(columns.length, 8));
      const cell = sheet.getCell(row, 1);
      cell.value = value;
      cell.fill = fill(index === 0 ? "FF17324F" : "FFEDF4FA");
      cell.font = { name: "맑은 고딕", size: index === 0 ? 19 : 10, bold: index === 0, color: { argb: index === 0 ? "FFFFFFFF" : "FF243A50" } };
      cell.alignment = { vertical: "middle", indent: 1, wrapText: true };
      sheet.getRow(row).height = index === 0 ? 36 : index === 2 && value.length > 100 ? 54 : 23;
    });

    const heading = sheet.getRow(headerRow);
    heading.values = columns.map(column => column.title);
    heading.height = 32;
    heading.eachCell(cell => {
      cell.fill = fill("FF23616F");
      cell.font = { name: "맑은 고딕", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });
    tableRows.forEach((values, index) => {
      const row = sheet.addRow(values);
      let visualLines = 1;
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        const value = values[column - 1];
        cell.fill = fill(index % 2 ? "FFF0F5FA" : "FFFFFFFF");
        cell.font = { name: "맑은 고딕", size: 10, color: { argb: "FF21364B" } };
        cell.alignment = { vertical: "middle", horizontal: typeof value === "number" ? "right" : "left", wrapText: true };
        if (Number.isInteger(value) && columns[column - 1].format === amount) cell.numFmt = integerAmount;
        if (name === "정산 요약" && column === 3 && value === "미확정") {
          cell.fill = fill("FFFFE9BD");
          cell.font = { ...cell.font, bold: true, color: { argb: "FF73490C" } };
        }
        if (typeof value === "string") {
          const width = columns[column - 1].width;
          const wrapped = value.split(/\r?\n/).reduce((total, line) => {
            const length = Array.from(line).reduce((sum, char) => sum + (char.charCodeAt(0) > 127 ? 2 : 1), 0);
            return total + Math.max(1, Math.ceil(length / (width - 2)));
          }, 0);
          visualLines = Math.max(visualLines, wrapped);
        }
      });
      row.height = Math.min(400, Math.max(23, 8 + 14 * visualLines));
    });
    if (!tableRows.length) {
      sheet.mergeCells(headerRow + 1, 1, headerRow + 1, Math.min(columns.length, 4));
      sheet.getCell(headerRow + 1, 1).value = "해당 내역이 없습니다.";
    }
    sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + tableRows.length, column: columns.length } };
  }

  addTable("정산 요약", summary, data.summaries.map(row => row.cells), "빈 금액은 미확정 또는 해당 없음 · 정정 반영 합계는 확정 건의 세전 산정액");
  if (data.format === "detail") {
    addTable("상세 구간", detail, data.lines, "저장된 구간 기준 · 포괄 제외 구간액은 부족액 비교 전 금액");
    addTable("정정 이력", adjustments, data.adjustments, "정정과 취소를 기록 시각 순으로 표시");
  }
  return workbook.xlsx.writeBuffer();
}
