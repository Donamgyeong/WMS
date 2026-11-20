import type { Dispatch, SetStateAction } from "react";
import { recordLabels } from "@/modules/calendar/personal-ui";
import type { CorrectionDraft } from "./correction-editor-domain";
import { eventTypes, type EventType } from "./domain";

export function CorrectionRecords({ draft, onChange, onAdd, disabled }: {
  draft: CorrectionDraft[];
  onChange: Dispatch<SetStateAction<CorrectionDraft[]>>;
  onAdd?: () => void;
  disabled?: boolean;
}) {
  return <>
    {draft.map((row, i) => <fieldset className="ws-correction-record" key={i}><legend>{i + 1}번째 기록{row.exclude ? " · 제외 예정" : ""}</legend><div className="ws-live-filters">
      <label>기록 종류<select aria-label={`기록 종류 ${i + 1}`} disabled={row.exclude} value={row.eventType} onChange={e => onChange(rows => rows.map((v, k) => k === i ? { ...v, eventType: e.target.value as EventType } : v))}>{eventTypes.map(v => <option key={v} value={v}>{recordLabels[v]}</option>)}</select></label>
      <label>정정 시각<input aria-label="정정 시각" disabled={row.exclude} required={!row.exclude} type="datetime-local" step="0.001" value={row.time} onChange={e => onChange(rows => rows.map((v, k) => k === i ? { ...v, time: e.target.value } : v))} /></label>
      {row.id ? <label className="ws-correction-exclude"><input type="checkbox" checked={row.exclude} onChange={e => onChange(rows => rows.map((v, k) => k === i ? { ...v, exclude: e.target.checked } : v))} />기록 제외</label> : <button className="ws-secondary" type="button" onClick={() => onChange(rows => rows.filter((_, k) => k !== i))}>추가 취소</button>}
    </div></fieldset>)}
    <button className="ws-secondary" type="button" disabled={disabled} onClick={() => { onAdd?.(); onChange(rows => [...rows, { eventType: "CLOCK_OUT", time: "", exclude: false }]); }}>누락 기록 추가</button>
  </>;
}
