import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ConfigurationEditor, type Action } from "./editor";

it.each<Action>(["department.save", "employee.create", "employee.save", "workplace.save", "policy.create", "policy.assign"])("%s 편집기에 중복 제목과 수동 새로고침을 표시하지 않는다", action => {
  const html = renderToStaticMarkup(createElement(ConfigurationEditor, { request: { action }, onSaved: async () => {} }));
  expect(html).not.toMatch(/<h[1-6]\b/);
  expect(html).not.toContain("편집 데이터 새로고침");
  expect(html).not.toContain("ws-config-toolbar");
  expect(html).toContain("편집 정보를 불러오는 중입니다.");
  expect(html).not.toContain("aria-pressed");
});

it("휴무 요일 필드는 값이 없으면 토·일, 비어 있으면 휴무 없음으로 해석한다", async () => {
  const { restWeekdayValues } = await import("./editor");
  expect(restWeekdayValues(undefined)).toEqual([0, 6]);
  expect(restWeekdayValues("1,6")).toEqual([1, 6]);
  expect(restWeekdayValues("")).toEqual([]);
});
