import { AttendanceError, eventTypes, nextState, workDate, type Event, type EventType, type State } from "./domain";
export type CorrectionChange = { operation: "ADD" | "UPDATE" | "EXCLUDE"; eventId?: string; eventType?: EventType; occurredAt?: string };
export function parseCorrection(value: unknown) {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.sessionId !== "string" || !v.sessionId || typeof v.requestId !== "string" || !/^[\w-]{8,100}$/.test(v.requestId) || typeof v.reason !== "string" || !v.reason.trim() || v.reason.length > 2000 || !Array.isArray(v.changes) || !v.changes.length || v.changes.length > 50) throw new AttendanceError(400, "근무 기록·요청 ID·정정 사유·변경 내용을 확인하세요.");
  const changes: CorrectionChange[] = v.changes.map((c: CorrectionChange) => {
    if (!c || !["ADD", "UPDATE", "EXCLUDE"].includes(c.operation) || (c.operation !== "ADD" && (typeof c.eventId !== "string" || !c.eventId)) || (c.operation !== "EXCLUDE" && (!eventTypes.includes(c.eventType!) || typeof c.occurredAt !== "string" || !/^20\d\d-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(c.occurredAt) || !Number.isFinite(Date.parse(c.occurredAt))))) throw new AttendanceError(400, "정정 이벤트와 시각을 확인하세요.");
    if (c.occurredAt && new Date(`${c.occurredAt.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) !== c.occurredAt.slice(0, 10)) throw new AttendanceError(400, "존재하지 않는 날짜입니다.");
    return { operation: c.operation, ...(c.operation !== "ADD" ? { eventId: c.eventId } : {}), ...(c.operation !== "EXCLUDE" ? { eventType: c.eventType, occurredAt: new Date(c.occurredAt!).toISOString() } : {}) };
  });
  return { sessionId: v.sessionId, requestId: v.requestId, reason: v.reason.trim(), changes };
}
export function replayCorrections(events: Event[], requests: { id: string; changes: CorrectionChange[] }[]) {
  const result = new Map(events.map(e => [e.id, { id: e.id, eventType: e.eventType, occurredAt: e.occurredAt, source: e.source }]));
  for (const request of requests) for (const [i, change] of request.changes.entries()) {
    const id = change.operation === "ADD" ? `correction:${request.id}:${i}` : change.eventId!;
    if (change.operation !== "ADD" && !result.has(id)) throw new AttendanceError(409, "정정 대상 이벤트가 변경되었습니다.");
    if (change.operation === "EXCLUDE") result.delete(id);
    else result.set(id, { id, source: result.get(id)?.source ?? "PC", eventType: change.eventType!, occurredAt: new Date(change.occurredAt!) });
  }
  return [...result.values()].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}
export function validateCorrectedEvents(events: Event[], date: string, now = new Date()) {
  let state: State = "NOT_STARTED";
  let previous = -Infinity;
  for (const e of events) {
    if (e.occurredAt.getTime() <= previous || e.occurredAt > now) throw new AttendanceError(409, "정정 시각이 중복되거나 미래입니다.");
    state = nextState(state, e.eventType); previous = e.occurredAt.getTime();
  }
  if (!events.length || state !== "FINISHED" || workDate(events[0].occurredAt) !== date) throw new AttendanceError(409, "정정 후 출근일을 유지하고 출근·휴게·퇴근 순서를 완성하세요.");
}
