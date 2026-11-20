import { expect, it } from "vitest";
import { correctionChanges, localInputTime } from "./correction-editor-domain";
const original = [{ id: "in", eventType: "CLOCK_IN" as const, occurredAt: "2026-11-13T00:00:12.345Z" }];
it("수정하지 않은 기록은 초·밀리초까지 보존하고 변경에서 제외한다", () => {
  const time = localInputTime(original[0].occurredAt);
  expect(time).toBe("2026-11-13T09:00:12.345");
  expect(correctionChanges(original, [{ id: "in", eventType: "CLOCK_IN", time, exclude: false }])).toEqual([]);
});
it("실제로 변경·추가·제외한 기록만 요청한다", () => {
  expect(correctionChanges(original, [{ id: "in", eventType: "CLOCK_IN", time: "2026-11-13T09:05", exclude: false }])).toEqual([{ operation: "UPDATE", eventId: "in", eventType: "CLOCK_IN", occurredAt: "2026-11-13T00:05:00.000Z" }]);
  expect(correctionChanges(original, [{ id: "in", eventType: "CLOCK_IN", time: "", exclude: true }])).toEqual([{ operation: "EXCLUDE", eventId: "in" }]);
  expect(correctionChanges(original, [{ eventType: "CLOCK_OUT", time: "2026-11-13T18:00", exclude: false }])).toEqual([{ operation: "ADD", eventType: "CLOCK_OUT", occurredAt: "2026-11-13T09:00:00.000Z" }]);
});
