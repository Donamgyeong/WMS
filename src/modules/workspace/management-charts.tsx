import { useState } from "react";
import { leaveLabel } from "@/modules/policy/leave";
import { duration } from "@/modules/dashboard/domain";
import { displayValue, nextDate, type ListFilters } from "./management-ui";
import { CalendarEditor } from "@/modules/calendar/editor";
import { LeaveEditor } from "@/modules/leave/editor";
import { ActionDialog } from "./action-dialog";
import type { ManagementData, ManagementRow } from "./management-types";

export function AllocationChart({ row }: { row?: ManagementRow }) {
  if (!row?.allocation) return null;
  const { actual, included, payable } = row.allocation;
  const format = (value: number | null) => value === null ? "미확정" : duration(value);
  return <section className="ws-live-card" aria-label="연장시간 구성"><h3>실제 연장 {format(actual)}</h3>
    {actual !== null && actual > 0 && included !== null && payable !== null && <div className="ws-time-track" aria-hidden="true"><i style={{width: `${included / actual * 100}%`}} /><i className="ws-extra" style={{width: `${payable / actual * 100}%`}} /></div>}
    <div className="ws-allocation-key"><span>포괄 포함 {format(included)}</span><span>추가 대상 {format(payable)}</span></div>
    <p className="ws-allocation-pay">추가 지급액 {row.cells[7]}</p></section>;
}

export function DepartmentTree({ rows, onSelect }: { rows: ManagementRow[]; onSelect: (id: string) => void }) {
  function branch(row: ManagementRow, ancestors: string[]) {
    const children = rows.filter(r => r.parentId === row.id && !ancestors.includes(r.id) && r.id !== row.id);
    const label = <button className="ws-secondary" onClick={() => onSelect(row.id)}>{row.cells[0]} · {row.cells[3]}명</button>;
    return <li key={row.id}>{label}{children.length > 0 && <details><summary>하위 부서 {children.length}곳</summary><ul>{children.map(r => branch(r, [...ancestors, row.id]))}</ul></details>}</li>;
  }
  return <section className="ws-live-card"><h2>조직도</h2><p>부서를 선택하면 직원 목록에 적용합니다.</p><ul>{rows.filter(r => !r.parentId).map(r => branch(r, []))}</ul></section>;
}

export function ScheduleGrid({ data, filters, employeeId, edit }: { data: ManagementData; filters: ListFilters; employeeId?: string; edit?: () => Promise<void> }) {
  const [offset, setOffset] = useState(0);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const [selected, setSelected] = useState(today >= data.from && today < data.to ? today : data.from);
  const dates: string[] = [];
  for (let d = data.from; d < data.to; d = nextDate(d)) dates.push(d);
  const week = dates.slice(offset, offset + 7);
  const holidays = data.sections.find(s => s.title === "휴일 목록")?.rows ?? [];
  const leaves = data.sections.find(s => s.title === "휴가·반차")?.rows ?? [];
  const members = data.employees.filter(p => (!employeeId || p.id === employeeId) && (!filters.department || (p.departmentId ?? "unassigned") === filters.department));
  const memberIds = new Set(members.map(p => p.id));
  const approvedLeaves = leaves.filter(r => r.employeeId && memberIds.has(r.employeeId) && r.cells[4] === "APPROVED");
  const overlapsDay = (day: string, row: ManagementRow) => row.dates && Date.parse(row.dates.from) < Date.parse(nextDate(day) + "T00:00:00+09:00") && Date.parse(row.dates.to) > Date.parse(day + "T00:00:00+09:00");
  const onDay = (day: string, id: string) => leaves.filter(r => r.employeeId === id && overlapsDay(day, r));
  const restDays = data.restWeekdays?.rest ?? [0, 6], mixedDays = data.restWeekdays?.mixed ?? [];
  function dayLabel(day: string) {
    const holiday = holidays.find(r => r.cells[0] === day)?.cells[1];
    if (holiday) return holiday;
    const weekday = new Date(day).getUTCDay();
    return restDays.includes(weekday) ? "휴무일" : mixedDays.includes(weekday) ? "정책별 상이" : "근무일";
  }
  const month = selected.slice(0, 7);
  const visibleDates = edit ? dates.filter(d => d.startsWith(month)) : week;
  const selectedHolidays = holidays.filter(r => r.cells[0] === selected);
  const selectedLeaves = members.flatMap(person => onDay(selected, person.id).map(row => ({ person, row })));
  const offsetDays = new Date(visibleDates[0]).getUTCDay();
  return <section className="ws-live-card"><h2>{edit ? "월간 공통 휴일" : "부서 주간 일정"}</h2>
    <p>직원·부서 조건은 휴가·반차에, 내용 검색은 아래 목록에 적용됩니다.</p>
    {!edit && <div className="ws-inline-actions"><button disabled={!offset} onClick={() => { setOffset(offset - 7); setSelected(dates[offset - 7]); }}>이전 7일</button>
      <button disabled={offset + 7 >= dates.length} onClick={() => { setOffset(offset + 7); setSelected(dates[offset + 7]); }}>다음 7일</button></div>}
    {edit ? <div className="ws-month-grid">{["일","월","화","수","목","금","토"].map(d => <span className="ws-month-weekday" key={d}>{d}</span>)}
      {Array.from({length: offsetDays}, (_,i) => <span key={i} />)}
      {visibleDates.map(day => {
        const holiday = holidays.find(r => r.cells[0] === day);
        const weekday = new Date(day).getUTCDay(), weekend = restDays.includes(weekday), mixed = !weekend && mixedDays.includes(weekday);
        const count = new Set(approvedLeaves.filter(r => overlapsDay(day, r)).map(r => r.employeeId)).size;
        const leaveLabel = count ? `승인 휴가·반차 ${count}명` : "";
        return <button key={day} type="button" data-kind={holiday ? "holiday" : weekend ? "weekend" : mixed ? "mixed" : "weekday"} aria-pressed={day === selected}
          aria-label={`${day} ${dayLabel(day)} ${leaveLabel}`.trim()} onClick={() => setSelected(day)}>
          <strong>{day.slice(-2)}</strong>{holiday && <small>휴일 · {holiday.cells[1]}</small>}{count > 0 && <small>{leaveLabel}</small>}
        </button>;
      })}</div> :
      <div className="ws-schedule-scroll"><table><caption>직원별 휴가·반차</caption><thead><tr><th>직원</th>{week.map(day => <th key={day}><button className="ws-secondary" onClick={() => setSelected(day)}>{day.slice(5)}<br />{dayLabel(day)}</button></th>)}</tr></thead>
      <tbody>{members.map(p => <tr key={p.id}><th scope="row">{p.name}</th>{week.map(day => <td key={day}>{onDay(day,p.id).map(r => leaveLabel(String(r.cells[1]), String(r.cells[6] ?? "")) + " · " + displayValue(r.cells[4])).join(", ") || "—"}</td>)}</tr>)}</tbody></table></div>}
    <section className="ws-day-detail" aria-label={`${selected} 일정`}>
      <header><h3>{selected} ({["일","월","화","수","목","금","토"][new Date(selected).getUTCDay()]})</h3><span className="ws-day-kind" data-kind={holidays.some(r => r.cells[0] === selected) ? "holiday" : dayLabel(selected) === "휴무일" ? "weekend" : dayLabel(selected) === "정책별 상이" ? "mixed" : "weekday"}>{dayLabel(selected)}</span></header>
      <div className="ws-inline-actions">{edit && <ActionDialog title="공통 휴일 등록·변경"><CalendarEditor key={selected} initialDate={selected} onSaved={edit} /></ActionDialog>}
    {edit && <ActionDialog title="휴가 등록·수정"><LeaveEditor key={`${selected}-${employeeId ?? ""}`} employees={data.employees} initialEmployeeId={employeeId} initialDate={selected} onSaved={edit} /></ActionDialog>}</div>
      <div><h4>휴일</h4>{selectedHolidays.length ? <ul>{selectedHolidays.map(r => <li key={r.id}><strong>{r.cells[1]}</strong><span>출처 {displayValue(r.cells[6])}</span></li>)}</ul> : <p>등록된 휴일이 없습니다.</p>}</div>
      <div><h4>휴가·반차</h4>{selectedLeaves.length ? <ul>{selectedLeaves.map(({ person, row }) => <li key={row.id}><strong>{person.name}</strong><span>{leaveLabel(String(row.cells[1]), String(row.cells[6] ?? ""))} · {displayValue(row.cells[4])}</span></li>)}</ul> : <p>해당 날짜에 등록된 휴가·반차가 없습니다.</p>}</div>
    </section>
  </section>;
}
