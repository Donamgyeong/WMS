import type { CorrectionChange } from "./correction-domain";
import type { EventType } from "./domain";
export type OriginalRecord = { id: string; eventType: EventType; occurredAt: string | Date };
export type CorrectionDraft = { id?: string; eventType: EventType; time: string; exclude: boolean };
export const localInputTime = (value: string | Date) => new Date(new Date(value).getTime() + 9 * 3600000).toISOString().slice(0, -1);
export function correctionChanges(originals: OriginalRecord[], draft: CorrectionDraft[]): CorrectionChange[] {
  return draft.flatMap<CorrectionChange>(row => {
    const original = originals.find(e => e.id === row.id);
    if (row.exclude) return row.id ? [{ operation: "EXCLUDE", eventId: row.id }] : [];
    const occurredAt = new Date(`${row.time}+09:00`).toISOString();
    if (original && original.eventType === row.eventType && new Date(original.occurredAt).toISOString() === occurredAt) return [];
    return [{ operation: row.id ? "UPDATE" : "ADD", ...(row.id ? { eventId: row.id } : {}), eventType: row.eventType, occurredAt }];
  });
}
