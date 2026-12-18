import { describe, expect, it } from "vitest";
import { configurationActions, detailSections, displayValue, isTechnicalCell, matchesList, monthRange, nextDate, previousDate, calculationStatus, recordQuery, shiftMonth } from "./management-ui";
import { policyFieldGroups } from "@/modules/admin-management/policy-field-groups";
import { basePolicyFields, choices, numberSettings, decimalSettings } from "@/modules/policy/settings";

const employees = [{ id: "kim", name: "김직원", departmentId: "dev", department: "개발" }];
describe("관리자 목록과 상세의 조회 계약", () => {
  it("행 선택은 목록의 직원·기간 조건을 변경하지 않고 별도 상세 조건을 만든다", () => {
    const list = { from: "2026-11-01", to: "2026-12-01" };
    expect(recordQuery(list, { id: "s", cells: [], employeeId: "kim", workDate: "2026-11-12" })).toEqual({ from: "2026-11-12", to: "2026-11-13", employeeId: "kim", workDate: "2026-11-12", calculationId: undefined });
    expect(list).toEqual({ from: "2026-11-01", to: "2026-12-01" });
  });
  it("정산 선택은 월 범위를 유지한다", () => {
    expect(recordQuery({ from: "2026-11-01", to: "2026-12-01" }, { id: "c", cells: [], employeeId: "kim", calculationId: "c" })).toMatchObject({ from: "2026-11-01", to: "2026-12-01", calculationId: "c" });
  });
  it("직원 조건으로 공통 설정을 숨기지 않고 목록 검색만 적용한다", () => {
    const filters = { department: "other", search: "본사", status: "" };
    expect(matchesList({ id: "place", cells: ["본사"] }, filters, employees)).toBe(true);
    expect(matchesList({ id: "s", employeeId: "kim", cells: ["김직원"] }, { ...filters, search: "" }, employees)).toBe(false);
  });
  it("원본·정정·계산 근거와 버전 이력을 목록 필터 대상으로 분류하지 않는다", () => {
    for (const title of ["원본 이벤트", "정정 이력", "계산 버전 이력", "선택 정산", "계산 근거", "정산 버전 이력"]) expect(detailSections.has(title)).toBe(true);
    expect(detailSections.has("근무일별 기록")).toBe(false);
  });
  it("화면에 표시한 한글 상태로도 목록을 검색할 수 있다", () => {
    expect(matchesList({ id: "s", cells: ["김직원", "FINISHED"] }, { search: "퇴근 완료", department: "", status: "" }, employees)).toBe(true);
  });
  it("업무 설정인 CIDR은 바로 표시하고 원본 ID·스냅샷만 기술 상세로 분리한다", () => {
    expect(isTechnicalCell("허용 CIDR", "127.0.0.0/8")).toBe(false);
    expect(isTechnicalCell("정책 ID", "policy-123")).toBe(true);
    expect(isTechnicalCell("입력 스냅샷", "{}")).toBe(true);
  });
  it("연말·윤년에도 선택한 월 전체를 조회한다", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-03-01" });
  });
  it("새 버전과 재배정을 수정으로 표현하지 않는다", () => {
    expect(configurationActions["근무 정책"].edit).not.toBe("새 버전 만들기");
    expect(configurationActions["정책 적용 이력"].edit).toBe("재배정");
    expect(displayValue("UNRESOLVED")).toBe("미확정");
    expect(displayValue("false")).toBe("아니오");
  });
  it("정책 항목을 누락·중복 없이 업무별 그룹으로 배치한다", () => {
    for (const [kind, definitions] of [["base", basePolicyFields], ["choices", choices], ["numbers", numberSettings], ["decimals", decimalSettings]] as const) {
      const keys = policyFieldGroups.flatMap(group => group[kind]);
      // 고정수당 비교 정책은 기본급·연장 시급 계약 모델에서 쓰지 않아 화면에서 숨긴다(저장된 값은 보존).
      const hidden = kind === "choices" ? ["allowanceComparison", "holidayCombination"] : kind === "decimals" ? ["holidayMultiplier"] : [];
      expect([...keys, ...hidden].sort()).toEqual(Object.keys(definitions).sort());
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

it("정산 미확정 사유 코드는 사유별로 서로 다른 업무 문구가 된다", async () => {
  const { splitCellItems } = await import("./management-ui");
  const { payrollReason } = await import("@/modules/payroll/reasons");
  const items = splitCellItems("미확정 사유", JSON.stringify(["ALLOCATION_UNDECIDED", "ROUNDING_UNDECIDED"]))!;
  expect(new Set(items.map(payrollReason)).size).toBe(2);
});

it("휴일 페이지 월 이동은 연도를 넘기고 해당 월 전체를 조회 범위로 만든다", () => {
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  expect(monthRange(shiftMonth("2026-11", 1))).toEqual({ from: "2026-12-01", to: "2027-01-01" });
});

describe("계산 상태와 종료일 포함 변환", () => {
  it("근무 종료와 계산 확정을 구분한다", () => {
    expect(calculationStatus({ provisional: true, unresolvedReasons: [] })).toBe("잠정 집계");
    expect(calculationStatus({ provisional: false, unresolvedReasons: ["NIGHT_END_UNDECIDED"] })).toBe("미확정");
    expect(calculationStatus({ provisional: false, unresolvedReasons: [] })).toBe("계산 완료");
  });
  it("화면 종료일(포함)과 API 종료일(제외)을 월말·연말에도 서로 변환한다", () => {
    expect(nextDate("2026-12-31")).toBe("2027-01-01");
    expect(previousDate("2027-01-01")).toBe("2026-12-31");
    expect(nextDate("2026-11-30")).toBe("2026-12-01");
    expect(previousDate("2026-12-01")).toBe("2026-11-30");
    expect(previousDate(nextDate("2028-02-29"))).toBe("2028-02-29");
  });
});
