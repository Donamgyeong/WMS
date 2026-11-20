import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

it("관리자 월간 캘린더는 일요일부터 시작하고 1일 앞에 요일 수만큼 빈칸을 둔다", async () => {
  const { ScheduleGrid } = await import("./management-charts");
  // 2026-11-01은 일요일, 2026-12-01은 화요일
  for (const [from, to, blanks] of [["2026-11-01", "2026-12-01", 0], ["2026-12-01", "2027-01-01", 2]] as const) {
    const html = renderToStaticMarkup(createElement(ScheduleGrid, { data: { asOf: "", from, to, employees: [], departments: [], sections: [], unavailable: [] }, filters: { search: "", department: "", status: "" }, edit: async () => {} }));
    const header = [...html.matchAll(/ws-month-weekday">(.)</g)].map(m => m[1]);
    expect(header).toEqual(["일", "월", "화", "수", "목", "금", "토"]);
    const afterHeader = html.split("토</span>")[1];
    expect(afterHeader.match(/^(<span><\/span>)*/)![0].length / "<span></span>".length).toBe(blanks);
  }
});

it("선택한 날짜 상세는 요일·구분과 휴일·휴가 항목을 나누어 보여주고 비어 있으면 안내한다", async () => {
  const { ScheduleGrid } = await import("./management-charts");
  const filters = { search: "", department: "", status: "" };
  const base = { asOf: "", from: "2026-11-01", to: "2026-12-01", employees: [], departments: [], unavailable: [] };
  const empty = renderToStaticMarkup(createElement(ScheduleGrid, { data: { ...base, sections: [] }, filters, edit: async () => {} }));
  expect(empty).toContain("2026-11-01 (일)");
  expect(empty).toContain("등록된 휴일이 없습니다.");
  expect(empty).toContain("해당 날짜에 등록된 휴가·반차가 없습니다.");
  const sections = [{ title: "휴일 목록", columns: [], rows: [{ id: "h", cells: ["2026-11-01", "창립기념일", "", "", "", "", "MANUAL"] }] }];
  const holiday = renderToStaticMarkup(createElement(ScheduleGrid, { data: { ...base, sections }, filters, edit: async () => {} }));
  expect(holiday).toContain("<strong>창립기념일</strong>");
  expect(holiday).toContain('data-kind="holiday">창립기념일');
});
