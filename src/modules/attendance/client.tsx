"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { dateTime } from "@/modules/dashboard/domain";
import styles from "./client.module.css";
import type { EventType, Input, State } from "./domain";
import { isMobileDevice, attendanceLocation } from "./browser-verification";
import { createAttendanceRequestId } from "./request-id";
type Status = { state: State; canStartNewSession: boolean; workDate: string; clockInAt: string | null; actualWorkMinutes: number; breakMinutes: number; needsReview: boolean; events: { id: string; eventType: EventType; occurredAt: string; source: string }[]; workplaces: { id: string; name: string }[] };
const labels: Record<EventType, string> = { CLOCK_IN: "출근하기", CLOCK_OUT: "퇴근하기", BREAK_START: "휴게 시작", BREAK_END: "휴게 종료" };
const states = { NOT_STARTED: "출근 전", WORKING: "근무 중", ON_BREAK: "휴게 중", FINISHED: "퇴근 완료" };
function duration(minutes: number) { return `${Math.floor(minutes / 60)}시간 ${Math.floor(minutes % 60)}분`; }
function time(at: string) { return dateTime(at); }
export function AttendancePanel({ onRecorded }: { onRecorded?: () => Promise<void> } = {}) {
  const [data, setData] = useState<Status>();
  const [place, setPlace] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const pending = useRef<Input | null>(null);
  const acting = useRef(false);
  const mobile = useRef(false);
  const refresh = useCallback(async () => {
    const response = await fetch("/api/attendance/status", { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error);
    setData(value);
    setPlace(current => current || value.workplaces[0]?.id || "");
    return value as Status;
  }, []);
  useEffect(() => {
    const initial = setTimeout(() => { void refresh().catch(e => setError(e.message)); }, 0);
    const interval = setInterval(() => { void refresh().catch(e => setError(e.message)); }, 30000);
    return () => { clearTimeout(initial); clearInterval(interval); };
  }, [refresh]);
  async function submit(eventType?: EventType) {
    if (acting.current) return;
    acting.current = true; setBusy(true); setError(""); setNotice("");
    try {
      if (!pending.current) {
        if (!eventType) return;
        const input: Input = { eventType, requestId: createAttendanceRequestId(), workplaceId: place };
        mobile.current = isMobileDevice(navigator);
        if (mobile.current) {
          input.location = await attendanceLocation(navigator, window.isSecureContext);
        }
        pending.current = input;
      }
      const response = await fetch("/api/attendance/events", { method: "POST", headers: { "Content-Type": "application/json", "x-attendance-device": mobile.current ? "MOBILE" : "PC" }, body: JSON.stringify(pending.current) });
      const value = await response.json();
      if (!response.ok) {
        if (response.status < 500) pending.current = null;
        throw new Error(value.error);
      }
      const action = labels[pending.current.eventType].replace("하기", "");
      pending.current = null; setRetry(false); setNotice(`${action} 기록 완료`);
      const updated = await refresh();
      const recorded = updated.events.find(e => e.id === value.eventId);
      if (recorded) setNotice(`${action} · ${time(recorded.occurredAt)} 기록 완료`);
      await onRecorded?.();
    } catch (e) {
      setRetry(Boolean(pending.current));
      setError(e instanceof Error ? e.message : "GPS 위치 권한과 연결 상태를 확인하세요.");
    } finally { acting.current = false; setBusy(false); }
  }
  const actions: EventType[] = !data ? [] : (data.state === "NOT_STARTED" || data.canStartNewSession) ? ["CLOCK_IN"] : data.state === "WORKING" ? ["BREAK_START", "CLOCK_OUT"] : data.state === "ON_BREAK" ? ["BREAK_END"] : [];
  return <section className={styles.panel} aria-label="출퇴근·휴게 기록">
    <div className={styles.heading}><h2>오늘의 근무</h2>{data && <strong className={styles.state}>{states[data.state]}</strong>}</div>
    {!data && !error && <p>기록을 불러오는 중입니다.</p>}
    {data && <>
      {data.needsReview && <p>{data.workDate} 출근 기록이 아직 종료되지 않았습니다.</p>}
      <dl className={styles.totals}>
        <div><dt>실근로</dt><dd className={styles.duration}>{duration(data.actualWorkMinutes)}</dd></div>
        <div><dt>휴게</dt><dd>{duration(data.breakMinutes)}</dd></div>
      </dl>
      <label className={styles.workplace}>근무지 <select value={place} disabled={busy || retry} onChange={e => setPlace(e.target.value)}>{data.workplaces.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {!data.workplaces.length && <p>등록된 근무지가 없습니다. 관리자에게 문의하세요.</p>}
      <div className={styles.actions}>{actions.map(type => <button key={type} disabled={busy || retry || !place} onClick={() => void submit(type)}>{labels[type]}</button>)}</div>
      <details className={styles.detail} id="today-records">
        <summary>근무 기록{data.events.length > 0 && ` · ${data.events.length}건`}</summary>
        {!data.events.length ? <p>아직 기록이 없습니다.</p> : <ol className={styles.records}>{data.events.map(e =>
          <li key={e.id}>{time(e.occurredAt)} · {labels[e.eventType]} · {e.source}</li>
        )}</ol>}
        <p>PC는 허용 IP, 모바일은 GPS 반경 100m를 확인합니다.</p>
      </details>
    </>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.success} role="status">{notice}</p>}
    {retry ? <button disabled={busy} onClick={() => void submit()}>같은 요청으로 다시 시도</button> : <button className={styles.refresh} disabled={busy} onClick={() => { void refresh().then(() => setError("")).catch(e => setError(e.message)); }}>기록 새로고침</button>}
  </section>;
}
