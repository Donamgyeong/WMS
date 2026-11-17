import { describe, expect, it } from "vitest";
import { parseCorrection, replayCorrections, validateCorrectedEvents } from "./correction-domain";
import type { Event } from "./domain";
const events: Event[] = [{ id: "in", eventType: "CLOCK_IN", occurredAt: new Date("2026-11-10T09:00:00+09:00"), source: "PC" }];
const out = { operation: "ADD" as const, eventType: "CLOCK_OUT" as const, occurredAt: "2026-11-10T18:00:00+09:00" };
describe("정정 입력·재생", () => {
  it("누락 퇴근을 보완하며 원본을 변경하지 않는다", () => {
    const replay = replayCorrections(events, [{ id: "r", changes: [out] }]);
    validateCorrectedEvents(replay, "2026-11-10"); expect(replay).toHaveLength(2); expect(events).toHaveLength(1);
  });
  it("없는 대상·미종료·출근일 이동·동일 시각은 거부한다", () => {
    expect(() => replayCorrections(events, [{ id: "r", changes: [{ operation: "EXCLUDE", eventId: "missing" }] }])).toThrow();
    expect(() => validateCorrectedEvents(events, "2026-11-10")).toThrow();
    const replay = replayCorrections(events, [{ id: "r", changes: [out] }]);
    expect(() => validateCorrectedEvents(replay, "2026-11-11")).toThrow();
    expect(() => validateCorrectedEvents([{ ...events[0] }, { ...events[0], id: "out", eventType: "CLOCK_OUT" }], "2026-11-10")).toThrow();
  });
  it("시각대 없는 입력·공백 사유·과도한 변경은 거부한다", () => {
    const v = { sessionId: "s", requestId: "request-123", reason: "퇴근 누락", changes: [out] };
    expect(parseCorrection(v).changes[0].occurredAt).toBe("2026-11-10T09:00:00.000Z");
    expect(() => parseCorrection({ ...v, reason: " " })).toThrow();
    expect(() => parseCorrection({ ...v, changes: [{ ...out, occurredAt: "2026-11-10T18:00" }] })).toThrow();
    expect(() => parseCorrection({ ...v, changes: Array(51).fill(out) })).toThrow();
  });
});
