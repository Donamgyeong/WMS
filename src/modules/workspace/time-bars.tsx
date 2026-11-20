import Link from "next/link";
import { duration } from "@/modules/dashboard/domain";

type TimeBar = { id: string; label: string; minutes: number; href?: string; provisional?: boolean };
export function TimeBars({ rows, reference, onSelect }: {
  rows: TimeBar[]; reference?: number; onSelect?: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const maximum = rows.reduce((max, row) => Math.max(max, row.minutes), reference ?? 480);
  if (!rows.length) return <p>표시할 근무 기록이 없습니다.</p>;
  return <ul className="ws-time-bars">{rows.map(row => {
    const excess = reference !== undefined ? Math.max(0, row.minutes - reference) : 0;
    const content = <><strong>{row.label}</strong><span className="ws-time-track" aria-hidden="true">
      <i className={excess > 0 ? "ws-over-limit" : undefined} style={{ width: `${row.minutes / maximum * 100}%` }} />
      {reference && <b style={{ left: `${reference / maximum * 100}%` }} />}
    </span><span>{duration(row.minutes)}{row.provisional && " · 잠정"}{excess > 0 && <small className="ws-excess">{excess < 1 ? "1분 미만" : duration(excess)} 초과</small>}</span></>;
    return <li key={row.id}>{row.href ? <Link href={row.href}>{content}</Link> : onSelect ?
      <button type="button" onClick={e => onSelect(row.id, e.currentTarget)}>{content}</button> : <div>{content}</div>}</li>;
  })}</ul>;
}

export function dailyTotals(records: { date: string; minutes: number; provisional: boolean }[]) {
  const days = new Map<string, TimeBar>();
  for (const record of records) {
    const day = days.get(record.date) ?? { id: record.date, label: record.date, minutes: 0 };
    day.minutes += record.minutes;
    day.provisional ||= record.provisional;
    days.set(record.date, day);
  }
  return Array.from(days.values()).sort((a, b) => a.id.localeCompare(b.id));
}
