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
