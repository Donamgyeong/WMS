"use client";
import { TimeBars, dailyTotals } from "@/modules/workspace/time-bars";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { getPersonalCalendar } from "./service";
import type { getPersonalAttendance } from "./personal-service";
import { workDate } from "@/modules/attendance/domain";
import { duration } from "@/modules/dashboard/domain";
import { dayAfter, range as validateRange } from "./domain";
import { monthRange, personalHref, personalQuery, personalReason, sourceLabel, type PersonalQuery } from "./personal-ui";
import styles from "./personal.module.css";
type Calendar = Awaited<ReturnType<typeof getPersonalCalendar>>;
type History = Awaited<ReturnType<typeof getPersonalAttendance>>;
const types = { WORKDAY: "근무일", HOLIDAY: "휴일", DAY_OFF: "휴무일" };
const events: Record<string, string> = { CLOCK_IN: "출근", CLOCK_OUT: "퇴근", BREAK_START: "휴게 시작", BREAK_END: "휴게 종료" };
const leaveStatuses: Record<string, string> = { APPROVED: "승인", PENDING: "대기", CANCELLED: "취소", REJECTED: "반려", UNDECIDED: "정책 미정" };
const previousDate = (day: string) => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
const at = (value: Date | string) => new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
export function PersonalView({ mode, initial, focusDetail = false }: { mode: "calendar" | "attendance"; initial?: PersonalQuery; focusDetail?: boolean }) {
  const today = workDate(new Date());
  const start = initial ?? personalQuery({}, today);
  const [view, setView] = useState(start.view);
  const [month, setMonth] = useState(start.from.slice(0, 7));
  const [from, setFrom] = useState(start.from), [to, setTo] = useState(previousDate(start.to));
  const [query, setQuery] = useState({ from: start.from, to: start.to });
  const [selected, setSelected] = useState(start.date);
  const detailHeading = useRef<HTMLHeadingElement>(null), listHeading = useRef<HTMLHeadingElement>(null);
  const [detailVersion, setDetailVersion] = useState(0);
  useEffect(() => { if (detailVersion) detailHeading.current?.focus(); }, [detailVersion]);
  const [calendar, setCalendar] = useState<Calendar>(); const [history, setHistory] = useState<History>();
  const initialFocus = useRef(focusDetail);
  useEffect(() => { if (history && initialFocus.current) { initialFocus.current = false; detailHeading.current?.focus(); } }, [history]);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (signal: AbortSignal) => {
    setBusy(true); setError(""); setCalendar(undefined); setHistory(undefined);
    try {
      const endpoints = mode === "calendar" ? ["calendar", "attendance"] : ["attendance"];
      const results = await Promise.all(endpoints.map(async endpoint => {
        const res = await fetch(`/api/me/${endpoint}?${new URLSearchParams(query)}`, { cache: "no-store", signal });
        const value = await res.json(); if (!res.ok) throw new Error(value.error); return value;
      }));
      if (!signal.aborted) { if (mode === "calendar") { setCalendar(results[0]); setHistory(results[1]); } else setHistory(results[0]); }
    } catch (e) { if (!signal.aborted) setError(e instanceof Error ? e.message : "조회에 실패했습니다."); }
    finally { if (!signal.aborted) setBusy(false); }
  }, [mode, query]);
  useEffect(() => { const controller = new AbortController(); const timer = setTimeout(() => void refresh(controller.signal), 0); return () => { clearTimeout(timer); controller.abort(); }; }, [refresh]);
  function commit(next: { from: string; to: string }, date: string, nextView: PersonalQuery["view"]) {
    setQuery(next); setSelected(date); setView(nextView); setMonth(next.from.slice(0, 7)); setFrom(next.from); setTo(previousDate(next.to));
    window.history.replaceState(null, "", personalHref(mode, { ...next, date, view: nextView }));
  }
  function changeMonth(value: string, date?: string) {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) return;
    const next = monthRange(value); commit(next, date ?? next.from, "month");
  }
  const trigger = useRef<HTMLElement | null>(null);
  function selectDate(date: string, source?: HTMLElement) {
    if (date < query.from || date >= query.to) return;
    trigger.current = source ?? document.activeElement as HTMLElement;
    setSelected(date); setDetailVersion(v => v + 1);
    window.history.replaceState(null, "", personalHref(mode, { ...query, date, view }));
  }
  const returnTo = personalHref(mode, { ...query, date: selected, view });
  const sessions = history?.sessions.filter(s => s.workDate === selected) ?? [];
  const detail = history?.details.find(s => s.workDate === selected);
  const schedule = calendar?.schedules.find(s => s.workDate === selected);
  const holidays = calendar?.holidays.filter(h => h.holidayDate === selected) ?? [];
  const leaves = calendar?.leaves.filter(l => new Date(l.startAt) < new Date(`${dayAfter(selected)}T00:00:00+09:00`) && new Date(l.endAt) > new Date(`${selected}T00:00:00+09:00`)) ?? [];
  const work = history?.sessions.reduce((total, session) => total + session.calculation.actualWorkMinutes, 0) ?? 0;
  const rest = history?.sessions.reduce((total, session) => total + session.calculation.breakMinutes, 0) ?? 0;
  const segments = history?.sessions.flatMap(session => session.calculation.segments) ?? [];
  const dates: string[] = []; for (let d = calendar?.from ?? query.to; d < (calendar?.to ?? query.to) && dates.length < 366; d = dayAfter(d)) dates.push(d);
  return <div className={`ws-live ${styles.personal}`}><p className="ws-live-eyebrow">MY WORKSPACE</p><h1>{mode === "calendar" ? "근무 캘린더" : "내 근태"}</h1>
    <p>서울 시간</p>
    <section className="ws-live-card" aria-label="조회 조건">
      {mode === "attendance" && <div className="ws-inline-actions" role="group" aria-label="조회 방식"><button className={view === "month" ? "ws-primary" : "ws-secondary"} aria-pressed={view === "month"} onClick={() => changeMonth(month)}>월별 조회</button><button className={view === "range" ? "ws-primary" : "ws-secondary"} aria-pressed={view === "range"} onClick={() => commit(query, selected, "range")}>기간 직접 지정</button></div>}
      {view === "month" || mode === "calendar" ? <div className="ws-live-filters"><button className="ws-secondary" onClick={() => changeMonth(shiftMonth(month, -1))}>이전 달</button><label>조회 월<input type="month" value={month} required onChange={e => changeMonth(e.target.value)} /></label><button className="ws-secondary" onClick={() => changeMonth(shiftMonth(month, 1))}>다음 달</button><button className="ws-secondary" onClick={() => changeMonth(today.slice(0, 7), today)}>오늘</button></div> : <form className="ws-live-filters" onSubmit={e => { e.preventDefault(); try { const next = validateRange(from, dayAfter(to)); commit(next, from, "range"); } catch (e) { setError(e instanceof Error ? e.message : "조회 기간을 확인하세요."); } }}><label>시작일<input type="date" required value={from} onChange={e => setFrom(e.target.value)} /></label><label>종료일 (포함)<input type="date" required value={to} onChange={e => setTo(e.target.value)} /></label><button className="ws-primary" disabled={busy}>기간 조회</button></form>}
      <p aria-label="적용된 조회 기간">적용됨: {query.from} ~ {previousDate(query.to)} (종료일 포함) · {view === "month" ? "월별 조회" : "사용자 지정 기간"}</p>
      <div className="ws-inline-actions"><button className="ws-secondary" disabled={busy} onClick={() => setQuery(q => ({ ...q }))}>다시 조회</button></div>
    </section>
    {busy && <p role="status">조회 중입니다.</p>}{error && <p role="alert">{error}</p>}
    {calendar?.warnings.map(w => <p role="status" key={w}>{w}</p>)}
    {history && <>
      {mode === "calendar" && calendar && <section className="ws-live-card" aria-label="월별 근무 일정"><h2 ref={listHeading} tabIndex={-1}>{month} 일정</h2><ul className={styles.legend} aria-label="일정 범례">
          <li><i className={styles.holidayMark} />휴일</li><li><i className={styles.leaveMark} />휴가·반차</li>
          <li><i className={styles.workMark} />근태</li><li><i className={styles.dayOffMark} />휴무일</li>
        </ul>
        <label className={styles.mobilePicker}>날짜 선택<input type="date" min={query.from} max={dates.at(-1)} required value={selected} onChange={e => { if (e.target.value >= query.from && e.target.value < query.to) selectDate(e.target.value, e.currentTarget); }} /></label>
        <div className={styles.calendar}>{["월", "화", "수", "목", "금", "토", "일"].map(d => <span className={styles.weekday} key={d}>{d}</span>)}
          {Array.from({ length: (new Date(`${query.from}T00:00:00Z`).getUTCDay() + 6) % 7 }, (_, i) => <span className={styles.spacer} key={`empty-${i}`} />)}
          {dates.map(day => {
            const schedule = calendar.schedules.find(s => s.workDate === day), holidays = calendar.holidays.filter(h => h.holidayDate === day);
            const leaves = calendar.leaves.filter(l => new Date(l.startAt) < new Date(`${dayAfter(day)}T00:00:00+09:00`) && new Date(l.endAt) > new Date(`${day}T00:00:00+09:00`));
            const worked = history.sessions.some(s => s.workDate === day);
            return <button type="button" className={styles.day} aria-pressed={selected === day}
              aria-current={day === today ? "date" : undefined} aria-label={`${day} 일정`}
              aria-describedby={`day-description-${day}`} key={day} onClick={e => selectDate(day, e.currentTarget)}>
              <strong>{day.slice(-2)}</strong>
              <span className={styles.marks} aria-hidden="true">
                {schedule?.dayType === "HOLIDAY" && <i className={styles.holidayMark} />}
                {leaves.length > 0 && <i className={styles.leaveMark} />}
                {worked && <i className={styles.workMark} />}
                {schedule?.dayType === "DAY_OFF" && <i className={styles.dayOffMark} />}
              </span>
              <span id={`day-description-${day}`} className={styles.visuallyHidden}>
                {[schedule ? types[schedule.dayType] : "일정 미등록", ...holidays.map(h => h.name),
                  ...leaves.map(l => `${l.leaveType === "HALF_DAY" ? "반차" : "휴가"} ${leaveStatuses[l.approvedStatus]}`),
                  worked ? "근태 기록 있음" : ""].filter(Boolean).join(" · ")}
              </span>
            </button>;
          })}
        </div>
        <details><summary>일정 기준</summary><p>공통 휴일은 전 직원에게 적용됩니다. 그 외 토·일은 휴무일, 평일은 근무일입니다. 휴가·반차는 다우오피스에서 신청·승인합니다.</p></details>
      </section>}
      {mode === "attendance" && <section className="ws-live-card" aria-label="기간 합계">
        <div className="ws-panel-heading"><h2>기간 합계</h2>{history.sessions.some(s => s.calculation.provisional) && <span>잠정</span>}</div>
        <dl className={styles.totals}><div><dt>실근로</dt><dd>{duration(work)}</dd></div><div><dt>휴게</dt><dd>{duration(rest)}</dd></div></dl>
        {work + rest > 0 && <div className={styles.splitBar} role="img" aria-label={`실근로 ${duration(work)}, 휴게 ${duration(rest)}`}>
          <span style={{ flexBasis: `${work / (work + rest) * 100}%` }} />
        </div>}
        <details><summary>연장·야간·휴일 및 집계 기준</summary>
          <p>연장 {flagMinutes(segments, "isOvertime")} · 야간 {flagMinutes(segments, "isNight")} · 휴일 {flagMinutes(segments, "isHolidayWork")}</p>
          <p>출근일 기준으로 집계합니다. 연장·야간·휴일은 서로 겹칠 수 있습니다.</p>
        </details>
      </section>}
      {mode === "attendance" && <section className="ws-live-card"><h2>날짜별 실근로</h2><p>출근일 기준 · 날짜 선택 시 상세 보기</p><TimeBars rows={dailyTotals(history.sessions.map(s => ({ date: s.workDate, minutes: s.calculation.actualWorkMinutes, provisional: s.calculation.provisional })))} onSelect={selectDate} /></section>}
      {mode === "attendance" && <section className="ws-live-card"><h2 ref={listHeading} tabIndex={-1}>근무 기록</h2><details><summary>기록 목록 · {history.sessions.length}건</summary>
        {history.sessions.length ? <div className="ws-live-table ws-management-table"><table><thead><tr><th>근무일</th><th>실근로</th><th>휴게</th><th>상태</th><th>상세</th></tr></thead><tbody>{history.sessions.map(s => <tr key={s.id}><td data-label="근무일">{s.workDate}</td><td data-label="실근로">{duration(s.calculation.actualWorkMinutes)}</td><td data-label="휴게">{duration(s.calculation.breakMinutes)}</td><td data-label="상태">{s.calculation.provisional ? "진행 중 · 잠정" : s.calculation.unresolvedReasons.length ? "미확정 항목 있음" : "계산 완료"}</td><td data-label="상세"><button onClick={e => selectDate(s.workDate, e.currentTarget)} aria-label={`${s.workDate} 상세`}>상세</button></td></tr>)}</tbody></table></div> : <p>근태 기록이 없습니다.</p>}
        </details>
      </section>}
      <section className="ws-live-card" aria-label="날짜 상세"><div className="ws-panel-heading"><h2 ref={detailHeading} tabIndex={-1}>{selected} 상세</h2><button className="ws-secondary" onClick={() => (trigger.current?.isConnected ? trigger.current : listHeading.current)?.focus()}>목록으로</button></div>
        {mode === "calendar" && <>
          <div className={styles.dayStatus}>
            <strong>{schedule ? types[schedule.dayType] : "일정 미등록"}</strong>
            {schedule && (schedule.isWorkScheduled ? <span>목표 {schedule.requiredWorkMinutes === null ? "미정" : duration(schedule.requiredWorkMinutes)}</span> : <span>근무 예정 없음</span>)}
          </div>
          {holidays.map(h => <details key={h.id}>
            <summary>{h.name}</summary>
            <p>{({ PUBLIC: "공휴일", SUBSTITUTE: "대체공휴일", COMPANY: "회사 휴일" })[h.holidayType]} · {h.isPaid === null ? "유급 여부 미정" : h.isPaid ? "유급" : "무급"} · {sourceLabel(h.source)}</p>
          </details>)}
          {leaves.map(l => <details key={l.id}>
            <summary>{l.leaveType === "HALF_DAY" ? "반차" : "휴가"} · {leaveStatuses[l.approvedStatus]}</summary>
            <p>{at(l.startAt)} ~ {at(l.endAt)} (종료 시각 제외)</p>
          </details>)}
        </>}
        {!sessions.length && <p>근태 기록이 없습니다.</p>}
        {sessions.map(s => {
          const { actualWorkMinutes, breakMinutes, provisional, segments } = s.calculation;
          const total = actualWorkMinutes + breakMinutes;
          return <article key={s.id} className={styles.session}>
            <strong>{provisional ? "진행 중 · 잠정 집계" : "종료된 근무"}</strong>
            <dl className={styles.totals}>
              <div><dt>실근로</dt><dd>{duration(actualWorkMinutes)}</dd></div>
              <div><dt>휴게</dt><dd>{duration(breakMinutes)}</dd></div>
            </dl>
            {total > 0 && <div className={styles.splitBar} role="img" aria-label={`실근로 ${duration(actualWorkMinutes)}, 휴게 ${duration(breakMinutes)}`}>
              <span style={{ flexBasis: `${actualWorkMinutes / total * 100}%` }} />
            </div>}
            {s.calculation.unresolvedReasons.length > 0 && <details><summary>확인할 사항</summary><ul>{s.calculation.unresolvedReasons.map(reason => <li key={reason}>{personalReason(reason)}</li>)}</ul></details>}
            <details><summary>계산 근거·근로 구간</summary><p>연장 {flagMinutes(segments, "isOvertime")} · 야간 {flagMinutes(segments, "isNight")} · 휴일 {flagMinutes(segments, "isHolidayWork")}</p><p>계산 버전 {s.calculationVersion}</p>{segments.map((seg, i) => <p key={i}>{at(seg.startedAt)}~{at(seg.endedAt)} · {duration(seg.durationMinutes)} · 연장 {flag(seg.isOvertime)} / 야간 {flag(seg.isNight)} / 휴일 {flag(seg.isHolidayWork)}</p>)}</details>
          </article>;
        })}
        {detail && <>
          <h3 className={styles.timelineHeading}>근무 타임라인</h3>
          {detail.events.length ? <ol className={styles.eventTimeline}>
            {detail.events.map(e => <li key={e.id}>
              <time dateTime={new Date(e.occurredAt).toISOString()}>{eventTime(e.occurredAt, selected)}</time>
              <strong>{events[e.eventType]}</strong>
            </li>)}
          </ol> : <p>정정 반영 기록이 없습니다.</p>}
          <details><summary>원본 이벤트</summary>{detail.originals.map(e => <p key={e.id}>{events[e.eventType]} · {at(e.occurredAt)}</p>)}</details>
          <details><summary>정정 신청 이력 · {detail.corrections.length}건</summary>
            {detail.corrections.length ? detail.corrections.map(c => <p key={c.id}>{leaveStatuses[c.status]} · {c.reason} · {at(c.createdAt)}</p>) : <p>정정 신청이 없습니다.</p>}
          </details>
          <Link href={`/me/corrections?${new URLSearchParams({ sessionId: detail.sessionId, workDate: selected, returnTo })}`}>근태 정정 신청 · 처리 이력 →</Link>
        </>}
      </section>
    </>}
  </div>;
}
function shiftMonth(month: string, delta: number) { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7); }
function flag(v: boolean | null) { return v === null ? "미정" : v ? "예" : "아니오"; }
function flagMinutes(segments: History["sessions"][number]["calculation"]["segments"], key: "isOvertime" | "isNight" | "isHolidayWork") { return segments.some(s => s[key] === null) ? "미정" : duration(segments.reduce((n, s) => n + (s[key] ? s.durationMinutes : 0), 0)); }

function eventTime(value: Date | string, selected: string) {
  const time = new Date(value);
  const clock = time.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  const date = workDate(time);
  return date === selected ? clock : `${date.slice(5).replace("-", ".")} ${clock}`;
}
