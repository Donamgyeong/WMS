import { describe, expect, it } from "vitest";
import { difference, objectBody, requiredText, sumAmounts } from "./domain";
describe("정산 별도 정정 금액", () => {
  it("누적 반영분을 차감하고 십진 정밀도와 음수·0원을 보존한다", () => {
    expect(difference("120000", "100000", "5000")).toBe("15000");
    expect(difference("90000", "100000", "5000")).toBe("-15000");
    expect(difference("0.3", "0.1", "0.2")).toBe("0");
    expect(sumAmounts(["0.1", "-0.2", "0.3"])).toBe("0.2");
    expect(difference("0", "-25.125", "0")).toBe("25.125");
  });
  it("미확정은 0으로 변환하지 않고 잘못된 요청을 거절한다", () => {
    expect(difference(null, "100", "0")).toBeNull();
    expect(() => requiredText("  ", "사유")).toThrow();
    expect(() => objectBody({ amount: 100 }, ["reason"])).toThrow();
    expect(() => sumAmounts(["NaN"])).toThrow();
  });
});
