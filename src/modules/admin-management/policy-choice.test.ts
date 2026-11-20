import { expect, it } from "vitest";
import { choices } from "@/modules/policy/settings";
import { policyChoice } from "./editor";

it("정책 설정 선택지는 미정 없이 첫 구체 선택지를 기본값으로 쓴다", () => {
  for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
    const value = policyChoice(key);
    expect(value).not.toBe("UNDECIDED");
    expect(Object.keys(choices[key].options)).toContain(value);
    expect(policyChoice(key, "UNDECIDED")).toBe(value);
  }
  expect(policyChoice("allocation", "NIGHT_FIRST")).toBe("NIGHT_FIRST");
  expect(choices.holidaySource.options.EXTERNAL).toBe("HuDy API 연동");
});
