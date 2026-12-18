import { expect, it } from "vitest";
import { choices, defaultSettings } from "@/modules/policy/settings";
import { policyChoice } from "./editor";

it("미정 정책은 선택지로 제공하며 저장·표시 과정에서 구체 값으로 바꾸지 않는다 (cc1e27a의 미정 제거를 되돌림)", () => {
  for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
    expect(Object.keys(choices[key].options)).toContain("UNDECIDED");
    expect(policyChoice(key)).toBe("UNDECIDED");
    expect(policyChoice(key, "UNDECIDED")).toBe("UNDECIDED");
    expect(policyChoice(key, "알수없음")).toBe("UNDECIDED");
    expect(defaultSettings[key]).toBe("UNDECIDED");
  }
  expect(policyChoice("allocation", "NIGHT_FIRST")).toBe("NIGHT_FIRST");
  expect(policyChoice("rounding", "HALF_UP")).toBe("HALF_UP");
  expect(choices.holidaySource.options.EXTERNAL).toBe("HuDy API 연동");
});
