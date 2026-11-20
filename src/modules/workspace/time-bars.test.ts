import { expect, it } from "vitest";
import { dailyTotals } from "./time-bars";

it("출근일별로 실근로를 합산하고 잠정 기록과 실제 0분을 보존한다", () => {
  expect(dailyTotals([
    {date: "2026-11-19", minutes: 90, provisional: false},
    {date: "2026-11-18", minutes: 0, provisional: false},
    {date: "2026-11-19", minutes: 20, provisional: true},
  ])).toEqual([
    {id: "2026-11-18", label: "2026-11-18", minutes: 0, provisional: false},
    {id: "2026-11-19", label: "2026-11-19", minutes: 110, provisional: true},
  ]);
});

it("52시간을 넘는 막대도 같은 눈금으로 표시하고 0분은 폭이 없다", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { TimeBars } = await import("./time-bars");
  const html = renderToStaticMarkup(createElement(TimeBars, {reference: 3120, rows: [
    { id: "over", label: "초과", minutes: 6240 },
    { id: "exact", label: "기준", minutes: 3120 },
    { id: "zero", label: "기록 없음", minutes: 0 },
  ]}));
  expect(html.match(/ws-over-limit/g)).toHaveLength(1);
  expect(html).toContain("52시간 0분 초과");
  expect(html).toContain("left:50%");
  expect(html).toContain("width:100%");
  expect(html).toContain("width:0%");
});

it("정산 시간과 금액 미확정을 독립적으로 표시한다", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { AllocationChart } = await import("./management-charts");
  const row = { id:"calc", cells:Array(8).fill("미확정"), allocationReasons:["포괄 차감 순서 미정"], allocation:{ actual:1200, included:960, payable:240 } };
  const html = renderToStaticMarkup(createElement(AllocationChart, {row}));
  expect(html).toContain("포괄 차감 순서 미정");
  expect(html).toContain("width:80%");
  expect(html).toContain("width:20%");
  expect(html).toContain("추가 지급액 미확정");
  expect(renderToStaticMarkup(createElement(AllocationChart, {row:{ ...row, allocation:{actual:1200, included:null, payable:null} }}))).not.toContain("width:");
});
