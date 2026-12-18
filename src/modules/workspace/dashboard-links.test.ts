import { describe, expect, it } from "vitest";
import { unresolvedHref } from "./dashboard-links";

const week = { from: "2026-12-14", to: "2026-12-20" };
describe("계산 미확정 기록 링크", () => {
  it("한 건이면 해당 근무일(오늘이 아닌 미확정일)의 상세를 연다", () => {
    const url = new URL(unresolvedHref("admin", "emp-1", ["2026-12-15"], week), "http://x");
    expect(url.pathname).toBe("/admin/attendance");
    expect(url.searchParams.get("workDate")).toBe("2026-12-15");
    expect(url.searchParams.get("employeeId")).toBe("emp-1");
    expect(url.searchParams.get("from")).toBe("2026-12-14");
    expect(url.searchParams.get("to")).toBe("2026-12-21");
  });
  it("여러 건이면 근무일을 고르지 않고 조회 주의 직원 목록을 연다", () => {
    const url = new URL(unresolvedHref("team", "emp 1", ["2026-12-15", "2026-12-16"], week), "http://x");
    expect(url.searchParams.has("workDate")).toBe(false);
    expect(url.searchParams.get("employeeId")).toBe("emp 1");
    expect(url.pathname).toBe("/team/attendance");
  });
});
