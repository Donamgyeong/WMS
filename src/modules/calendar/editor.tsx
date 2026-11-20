"use client";
import { useCallback, useEffect, useState } from "react";
import { dateTime } from "@/modules/dashboard/domain";
import type { getCalendarConfiguration } from "./service";
import { COMMON_CALENDAR_ID } from "./common";
import { parseChange } from "./domain";
import { toExclusiveEnd, toInclusiveEnd } from "@/shared/time/inclusive-end";
import { workDate } from "@/modules/attendance/domain";
import { StatusMessage } from "@/modules/workspace/feedback";
type Data = Awaited<ReturnType<typeof getCalendarConfiguration>>;
const kinds = { calendar: "캘린더", holiday: "휴일", assignment: "직원 캘린더 배정", schedule: "개인 근무·휴무" };
export function CalendarEditor({ onSaved, employeeId, initialDate }: { onSaved: () => Promise<void>; employeeId?: string; initialDate?: string }) {
  const [data, setData] = useState<Data>();
  const [kind, setKind] = useState<keyof typeof kinds>("holiday");
  const [id, setId] = useState("");
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Record<string, unknown>>();
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/calendar", { cache: "no-store" }); const value = await res.json();
      if (!res.ok) throw new Error(value.error); setData(value); setError(""); setId(value.holidays.find((h: Data["holidays"][number]) => h.calendarId === COMMON_CALENDAR_ID && h.holidayDate === initialDate)?.id ?? ""); setPreview(undefined);
    } finally { setLoading(false); }
  }, [initialDate]);
  useEffect(() => { const timer = setTimeout(() => void refresh().catch(e => setError(e.message)), 0); return () => clearTimeout(timer); }, [refresh]);
  const items = !data ? [] : kind === "calendar" ? data.calendars : kind === "holiday" ? data.holidays.filter(h => h.calendarId === COMMON_CALENDAR_ID) : kind === "assignment" ? data.assignments : data.schedules;
  const selected = items.find(i => i.id === id) as Record<string, unknown> | undefined;
  function prepare(form: HTMLFormElement) {
    if (!data) return;
    const f = new FormData(form), v = Object.fromEntries(f) as Record<string, unknown>;
    if (kind === "schedule") { v.employeeIds = f.getAll("employeeIds"); v.requiredWorkMinutes = v.requiredWorkMinutes === "" ? null : Number(v.requiredWorkMinutes); v.isWorkScheduled = v.isWorkScheduled === "true"; }
    if (kind === "holiday") v.calendarId = COMMON_CALENDAR_ID;
    if (kind === "holiday") v.isPaid = v.isPaid === "null" ? null : v.isPaid === "true";
    const remove = Boolean(kind === "schedule" && id) || v.remove === "true";
    const candidate = remove ? { kind, id, revision: data.revision, reason: v.reason, remove } : { ...v, kind, id, revision: data.revision, remove };
    try { parseChange(candidate); setPreview(candidate); setError(""); setNotice(""); }
    catch (e) { setPreview(undefined); setError(e instanceof Error ? e.message : "변경 내용을 확인하세요."); }
  }
  async function save() {
    if (!preview || busy) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(preview) }); const value = await res.json();
      if (!res.ok) throw new Error(value.error);
      setNotice(value.message); await refresh(); await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "저장에 실패했습니다."); } finally { setBusy(false); }
  }
  const today = workDate(new Date());
  const field = (key: string, fallback = "") => String(selected?.[key] ?? fallback);
  const name = (entry: { id: string }) => {
    const row = entry as Record<string, unknown>;
    if (kind === "schedule") return `${data?.employees.find(e => e.id === row.employeeId)?.name ?? row.employeeId} · ${row.workDate} (제외 전용)`;
    if (kind === "assignment") return `${data?.employees.find(e => e.id === row.employeeId)?.name ?? row.employeeId} · ${row.effectiveFrom}~${toInclusiveEnd(row.effectiveTo as string | null) ?? "계속"}`;
    return `${row.holidayDate ?? ""} ${row.name}`;
  };
  const count = preview && kind === "schedule" && !preview.remove ? (preview.employeeIds as string[]).length * ((Date.parse(toExclusiveEnd(String(preview.to))) - Date.parse(String(preview.from))) / 86400000) : 0;
  const conflicts = preview && kind === "schedule" && !preview.remove ? data?.schedules.filter(s => (preview.employeeIds as string[]).includes(s.employeeId) && s.workDate >= String(preview.from) && s.workDate < toExclusiveEnd(String(preview.to))) ?? [] : [];
  const display = (key: string, value: unknown): string => {
    if (value === null || value === "") return key === "effectiveTo" ? "무기한" : "미정";
    if (Array.isArray(value)) return value.map(id => data?.employees.find(e => e.id === id)?.name ?? id).join(", ");
    if (key === "employeeId") return data?.employees.find(e => e.id === value)?.name ?? String(value);
    if (key === "calendarId") return data?.calendars.find(c => c.id === value)?.name ?? "이전에 등록된 캘린더";
    if (typeof value === "boolean") return value ? "예" : "아니오";
    return ({ PUBLIC: "공휴일", SUBSTITUTE: "대체공휴일", COMPANY: "회사 휴일", WORKDAY: "근무일", HOLIDAY: "휴일", DAY_OFF: "휴무일", "Asia/Seoul": "서울 시간" } as Record<string, string>)[String(value)] ?? String(value);
  };
  const describeRows = (value: unknown) => !Array.isArray(value) || !value.length ? <p>없음</p> : value.map((row: Record<string, unknown>, i) => <p key={i}>{["employeeId", "calendarId", "name", "holidayDate", "holidayType", "dayType", "effectiveFrom", "effectiveTo", "workDate", "isWorkScheduled", "requiredWorkMinutes", "isPaid", "source", "timezone"].filter(k => k in row).map(k => `${({ employeeId: "직원", calendarId: "캘린더", name: "이름", holidayDate: "날짜", holidayType: "종류", dayType: "날짜 구분", effectiveFrom: "시작일", effectiveTo: "종료일", workDate: "근무일", isWorkScheduled: "근무 예정", requiredWorkMinutes: "의무 실근로(분)", isPaid: "유급", source: "출처", timezone: "시간대" } as Record<string, string>)[k]}: ${display(k, k === "effectiveTo" ? toInclusiveEnd(row[k] as string | null) : row[k])}`).join(" · ")}</p>);
  return <section className="ws-live-card"><h2>공통 휴일 편집</h2>
    <p>공통 캘린더에 등록된 날짜는 전 직원의 휴일입니다. 토·일은 휴무일, 나머지는 근무일입니다. 변경 사유와 변경 전후 기록을 보존합니다. 공휴일은 HuDy API로 등록되며 회사 휴일만 직접 등록합니다. 휴가·반차 신청과 승인은 다우오피스를 이용하세요.</p>
    {error && <StatusMessage tone="error" title="저장하지 못했습니다">{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}
    <div className="ws-inline-actions"><button disabled={busy || loading} onClick={() => void refresh().catch(e => setError(e.message))}>편집 데이터 새로고침</button></div>
    {!data ? !error && <p>편집 데이터를 불러오는 중입니다.</p> : <fieldset disabled={busy || loading} style={{ border: 0, padding: 0, minWidth: 0 }}>
      <div className="ws-live-filters"><label>편집 종류<select aria-label="편집 종류" value={kind} onChange={e => { setKind(e.target.value as keyof typeof kinds); setId(""); setPreview(undefined); }}>{Object.entries(kinds).filter(([key]) => key === "holiday").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {<label>편집 대상<select aria-label="편집 대상" value={id} onChange={e => { setId(e.target.value); setPreview(undefined); }}><option value="">{kind === "schedule" ? "등록·변경 (직원·날짜 선택)" : "신규 등록"}</option>{items.map(i => <option key={i.id} value={i.id}>{name(i)}</option>)}</select></label>}</div>
      {kind === "schedule" && <p>직원·날짜가 같은 기존 일정은 미리보기 후 교체합니다. 일정을 제외하려면 편집 대상에서 해당 기록을 선택하세요.</p>}
      <form key={`${kind}-${id}-${data.revision}`} onChange={() => setPreview(undefined)} onSubmit={e => { e.preventDefault(); prepare(e.currentTarget); }}>
        <div className="ws-live-filters">
          {(kind === "calendar" || kind === "holiday") && <label>이름<input name="name" required defaultValue={field("name")} maxLength={254} /></label>}

          {kind === "holiday" && <>
            <label>휴일 날짜<input type="date" name="holidayDate" required defaultValue={field("holidayDate", initialDate ?? today)} /></label>
            <label>휴일 종류<select name="holidayType" defaultValue={field("holidayType", "COMPANY")}><option value="PUBLIC">공휴일</option><option value="SUBSTITUTE">대체공휴일</option><option value="COMPANY">회사 휴일</option></select></label>
            <label>유급 여부<select name="isPaid" defaultValue={String(selected?.isPaid ?? "null")}><option value="null">미정</option><option value="true">유급</option><option value="false">무급</option></select></label>
            <label>출처<input name="source" required defaultValue={field("source", "MANUAL")} /></label>
          </>}
          {kind === "assignment" && <label>배정 직원<select name="employeeId" required defaultValue={field("employeeId", employeeId ?? "")}><option value="">선택</option>{data.employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
          {kind === "schedule" && <label>대상 직원 (복수 선택)<select aria-label="대상 직원 (복수 선택)" name="employeeIds" multiple defaultValue={employeeId ? [employeeId] : []} required={!id} size={4}>{data.employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
          {(kind === "assignment" || kind === "schedule") && <>
            <label>적용 시작일<input type="date" name={kind === "assignment" ? "effectiveFrom" : "from"} required defaultValue={field("effectiveFrom", field("workDate", today))} /></label>
            <label>적용 종료일<input type="date" name={kind === "assignment" ? "effectiveTo" : "to"} required={kind === "schedule"} defaultValue={kind === "schedule" ? today : toInclusiveEnd(selected?.effectiveTo as string | null | undefined) ?? ""} /></label>
          </>}
          {kind === "schedule" && <>
            <label>날짜 구분<select name="dayType"><option value="WORKDAY">근무일</option><option value="DAY_OFF">휴무일</option><option value="HOLIDAY">휴일</option></select></label>
            <label>근무 예정<select name="isWorkScheduled"><option value="true">있음</option><option value="false">없음</option></select></label>
            <label>의무 실근로 (분, 빈값은 미정)<input type="number" name="requiredWorkMinutes" min="0" max="1440" step="1" /></label>
          </>}
          {id && <label>처리<select name="remove">{kind !== "schedule" && <option value="false">수정</option>}<option value="true">제외 (변경 이력 보존)</option></select></label>}
          <label>변경 사유<input name="reason" required maxLength={254} /></label>
          <button type="submit">변경 미리보기</button>
        </div>
      </form>
      {preview && <section aria-label="변경 미리보기"><h3>변경 미리보기</h3>
        {preview.remove === true && selected && <p>제외 대상: {name(selected as { id: string })}</p>}
        <p>{kinds[kind]} · {preview.remove ? "제외" : id ? "수정" : "등록"}{kind === "schedule" && !id && ` · ${count}건 중 기존 일정 ${conflicts.length}건 교체`}</p>
        <dl>{Object.entries(preview).filter(([k]) => !["revision", "kind", "id", "remove"].includes(k)).map(([k, v]) => <div key={k}><dt>{{ name: "이름", calendarId: "캘린더", holidayDate: "날짜", holidayType: "종류", isPaid: "유급", source: "출처", employeeId: "직원", employeeIds: "직원", from: "시작일", to: "종료일", effectiveFrom: "시작일", effectiveTo: "종료일", dayType: "날짜 구분", isWorkScheduled: "근무 예정", requiredWorkMinutes: "의무 실근로 (분)", reason: "사유" }[k] ?? k}</dt><dd>{display(k, v)}</dd></div>)}</dl>
        <p>과거 변경은 저장된 계산에 영향을 줄 수 있습니다. 근태·임금 재계산은 별도로 실행하며 확정 정산은 보존합니다.</p>
        {conflicts.length > 0 && <p>기존 일정: {conflicts.map(s => `${data.employees.find(e => e.id === s.employeeId)?.name} ${s.workDate} ${s.dayType}`).join(", ")}</p>}
        <div className="ws-inline-actions"><button onClick={() => void save()} disabled={busy || loading}>변경 저장</button><button onClick={() => setPreview(undefined)}>취소</button></div>
      </section>}
      <details><summary>최근 변경 이력 ({data.changes.length}건)</summary>{data.changes.length ? data.changes.map(c => <article key={c.id}><p>{dateTime(c.createdAt)} · {data.employees.find(e => e.id === c.actorId)?.name ?? c.actorId} · {kinds[c.kind as keyof typeof kinds] ?? c.kind} · {c.reason}</p><details><summary>변경 전후</summary><h4>변경 전</h4>{describeRows(c.before)}<h4>변경 후</h4>{describeRows(c.after)}</details></article>) : <p>변경 이력이 없습니다.</p>}</details>
    </fieldset>}
  </section>;
}
