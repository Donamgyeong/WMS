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

it("문서 확정 기본값이 있는 선택지는 첫 선택지가 아니라 문서 기본값을 쓴다", () => {
  expect(policyChoice("holidayInclusion")).toBe("EXCLUDE");
  expect(policyChoice("nonOvertimeNight", "UNDECIDED")).toBe("ADD_PREMIUM");
  expect(policyChoice("overtimeApproval")).toBe("NOT_REQUIRED");
  expect(policyChoice("holidayInclusion", "INCLUDE")).toBe("INCLUDE");
});
