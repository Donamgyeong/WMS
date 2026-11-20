import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { groupIssues, issueVisibleLimit, splitIssues } from "./issues";
import { FieldRows, IssueGroup, StatusMessage, errorText } from "./feedback";
import { splitCellItems } from "./management-ui";
import { payrollWarningIssue } from "@/modules/payroll/reasons";

const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node);
const make = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `사유 ${i}` }));

describe("이슈 목록 모델", () => {
  it("같은 사유는 건수로 묶고 다른 사유는 유지한다", () => {
    const grouped = groupIssues([{ title: "A" }, { title: "B" }, { title: "A" }, { title: "A", detail: "2026-11-01" }]);
    expect(grouped).toEqual([{ title: "A", count: 2 }, { title: "B", count: 1 }, { title: "A", detail: "2026-11-01", count: 1 }]);
  });
  it("표시 한도를 넘는 항목은 접힌 쪽으로 나눈다", () => {
    for (const total of [0, 1, 5, 20]) {
      const { visible, hidden } = splitIssues(make(total));
      expect(visible).toHaveLength(Math.min(total, issueVisibleLimit));
      expect(hidden).toHaveLength(Math.max(0, total - issueVisibleLimit));
    }
  });
});

describe("공통 메시지 컴포넌트", () => {
  it("오류·주의는 alert, 나머지는 status 역할을 쓰고 본문 문구를 그대로 보존한다", () => {
    expect(html(createElement(StatusMessage, { tone: "error" }, "접근 권한이 없습니다."))).toContain('role="alert"');
    expect(html(createElement(StatusMessage, { tone: "warning" }, "x"))).toContain('role="alert"');
    for (const tone of ["info", "success", "loading"] as const) expect(html(createElement(StatusMessage, { tone }, "x"))).toContain('role="status"');
    expect(html(createElement(StatusMessage, { tone: "error" }, "접근 권한이 없습니다."))).toContain("<p>접근 권한이 없습니다.</p>");
  });
  it("제목·보조 문구·조치 버튼을 본문과 분리한다", () => {
    const out = html(createElement(StatusMessage, { tone: "error", title: "조회하지 못했습니다", note: "이전 조회 결과입니다.", action: createElement("button", null, "다시 조회") }, "서버 오류"));
    expect(out).toContain("<strong>조회하지 못했습니다</strong>");
    expect(out).toContain("<small>이전 조회 결과입니다.</small>");
    expect(out).toContain('<div class="ws-message-action"><button>다시 조회</button></div>');
    expect(out).not.toContain("서버 오류 이전");
  });
  it("사유가 없으면 그룹을 그리지 않고 건수를 먼저 표시한다", () => {
    expect(html(createElement(IssueGroup, { tone: "error", title: "미확정 사유", issues: [] }))).toBe("");
    const out = html(createElement(IssueGroup, { tone: "error", title: "미확정 사유", issues: [{ title: "A" }, { title: "A" }, { title: "B" }] }));
    expect(out).toContain("3건");
    expect(out).toContain("2건</em>");
    expect(out).not.toContain("<details>");
  });
  it("5건을 넘으면 나머지를 접어 보여 준다", () => {
    const out = html(createElement(IssueGroup, { tone: "warning", title: "근무·휴게 경고", issues: make(20) }));
    expect(out).toContain("나머지 15건 보기");
    expect((out.match(/<li>/g) ?? []).length).toBe(20);
    expect(out.indexOf("<details>")).toBeGreaterThan(out.indexOf("사유 4"));
  });
  it("항목 보조 정보와 링크를 제목과 분리한다", () => {
    const out = html(createElement(IssueGroup, { tone: "info", title: "t", issues: [{ title: "계약 확인", detail: "2026-11-03", href: "/admin/contracts", linkLabel: "이동" }] }));
    expect(out).toContain("<small>2026-11-03</small>");
    expect(out).toContain('<a href="/admin/contracts">이동</a>');
  });
  it("필드 행은 라벨과 값을 분리하고 긴 사유는 넓게 표시한다", () => {
    const out = html(createElement(FieldRows, { rows: [{ label: "금액", value: "1원" }, { label: "사유", value: "길다", wide: true }] }));
    expect(out).toContain("<dt>금액</dt><dd>1원</dd>");
    expect(out).toContain('class="ws-field-wide"');
  });
  it("네트워크·파싱 오류는 일반 문구로 바꾸고 업무 문구는 유지한다", () => {
    expect(errorText(new Error("Failed to fetch"), "조회에 실패했습니다.")).toBe("조회에 실패했습니다.");
    expect(errorText(new Error("Unexpected token < in JSON"), "조회에 실패했습니다.")).toBe("조회에 실패했습니다.");
    expect(errorText(new Error("최대 366일까지 조회할 수 있습니다."), "x")).toBe("최대 366일까지 조회할 수 있습니다.");
    expect(errorText(undefined, "기본")).toBe("기본");
  });
});

describe("계산 경고와 복수 값 셀", () => {
  it("경고는 사유와 날짜·기록분을 분리한다", () => {
    expect(payrollWarningIssue({ code: "BREAK_REQUIREMENT_UNMET", workDate: "2026-11-03", actualMinutes: 30, requiredMinutes: 60 })).toEqual({ title: "기록된 휴게시간이 의무 휴게시간보다 짧습니다.", detail: "2026-11-03 · 기록 30분 / 기준 60분" });
  });
  it("복수 값 열만 항목으로 나누고 미등록·미확정 표시는 건드리지 않는다", () => {
    expect(splitCellItems("허용 CIDR", "10.0.0.0/8, ::1/128")).toEqual(["10.0.0.0/8", "::1/128"]);
    expect(splitCellItems("허용 CIDR", "등록 없음")).toBeNull();
    expect(splitCellItems("미확정 사유", '["A","B"]')).toEqual(["A", "B"]);
    expect(splitCellItems("미확정 사유", "—")).toBeNull();
    expect(splitCellItems("근무·휴게 경고", "2026-11-03 · 가 (기록 1분 / 기준 2분) · 2026-11-04 · 나 (기록 3분 / 기준 4분)")).toHaveLength(2);
    expect(splitCellItems("직원", "a, b")).toBeNull();
  });
});
