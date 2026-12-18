"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { duration, dateTime } from "@/modules/dashboard/domain";
import type { Overview } from "./dashboard-types";
import { TimeBars } from "./time-bars";
import { nextDate } from "./management-ui";
import { unresolvedHref } from "./dashboard-links";
import { StatusMessage } from "./feedback";
const states: Record<string, string> = { NOT_STARTED: "출근 기록 없음", WORKING: "근무 중", ON_BREAK: "휴게 중", FINISHED: "퇴근 완료" };
export function WorkspaceDashboard({ area }: { area: "team" | "admin" }) {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState(false);
  const [week, setWeek] = useState("");
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++latest.current;
    setBusy(true);
    try {
      const response = await fetch(`/api/${area}/dashboard${week ? `?week=${week}` : ""}`, { cache: "no-store" });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      if (version !== latest.current) return;
      setData(value); setError("");
    } catch (e) { if (version === latest.current) setError(e instanceof Error ? e.message : "현황 조회에 실패했습니다."); }
    finally { if (version === latest.current) setBusy(false); }
  }, [area, week]);
  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => void refresh(), 30000);
    return () => { clearTimeout(first); clearInterval(interval); };
  }, [refresh]);
  const [stateFilter, setStateFilter] = useState("");
  const [draftDepartment, setDraftDepartment] = useState("");
  const rows = data?.employees.filter(e => !department || (e.departmentId ?? "unassigned") === department) ?? [];
  const currentWeek = !!data && data.from <= data.today && data.today <= data.to;
  const visible = rows.filter(e => e.name.toLowerCase().includes(search.trim().toLowerCase()) && (!currentWeek || !stateFilter || e.state === stateFilter));
  const missing = rows.flatMap(e => e.missingDates.map(date => ({ id: `${e.id}-${date}`, name: e.name, employeeId: e.id, date })));
  return <div className="ws-live">
    <h1>{area === "admin" ? "전체 운영 현황" : "우리 부서의 오늘"}</h1>
    <p>{data ? `${data.today} · 서울 시간` : error ? "현황을 조회하지 못했습니다." : "현황을 불러오는 중입니다."}</p>
    <div className="ws-live-filters">
      <label>부서<select aria-label="부서" value={draftDepartment} onChange={e => setDraftDepartment(e.target.value)}><option value="">전체 부서</option>{data?.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}{data?.employees.some(e => e.departmentId === null) && <option value="unassigned">부서 미배정</option>}</select></label>
      <button onClick={() => { setDepartment(draftDepartment); setStateFilter(""); }}>부서 조회</button>
      <button onClick={() => void refresh()} disabled={busy}>현황 새로고침</button>
    </div>
    {error && <StatusMessage tone="error" title="현황을 조회하지 못했습니다" note={data ? "이전 조회 결과입니다." : undefined}>{error}</StatusMessage>}
    {data && <>
      <p>근태 현황 범위 · {data.departments.find(d => d.id === department)?.name ?? (department ? "부서 미배정" : area === "admin" ? "전체 조직" : "담당 부서 전체")}</p>
      <div className="ws-live-metrics">
        {[["미종료 기록", missing.length], ["계산 미확정", rows.filter(e => e.unresolvedDates.length).length], ...(currentWeek ? [["출근 기록 없음", rows.filter(e => e.state === "NOT_STARTED" && !e.onLeave).length]] : []), ["재직 직원", rows.length], ["근무 중", rows.filter(e => e.state === "WORKING").length], ["휴게 중", rows.filter(e => e.state === "ON_BREAK").length], ["승인 휴가·반차", rows.filter(e => e.onLeave).length]].map(([label, count]) => <section key={label} className="ws-live-card" data-zero={count === 0}><h2>{label}</h2><strong>{count}{label === "미종료 기록" ? "건" : "명"}</strong></section>)}
      </div>
      <section className="ws-live-card" aria-label="미종료 근무 확인"><h2>미종료 근무 확인</h2>{missing.length ? <ul>{missing.map(m => <li key={m.id}><Link href={`/${area}/attendance?employeeId=${encodeURIComponent(m.employeeId)}&workDate=${m.date}`}>{m.name} · {m.date} 출근 후 미종료 · 기록 확인 →</Link></li>)}</ul> : <p>이전 근무일의 미종료 기록이 없습니다.</p>}</section>
      {area === "admin" && <section className="ws-live-card" aria-label="부서별 오늘 현황"><h2>부서별 오늘 현황</h2>{rows.length ? <div className="ws-live-table ws-management-table"><table>
        <thead><tr><th scope="col">부서</th><th scope="col">재직</th>{Object.entries(states).map(([state, label]) => <th key={state} scope="col">{label}</th>)}<th scope="col">승인 휴가·반차</th></tr></thead>
        <tbody>{[...new Set(rows.map(e => e.departmentId ?? "unassigned"))].map(id => {
          const members = rows.filter(e => (e.departmentId ?? "unassigned") === id);
          return <tr key={id}><th scope="row">{members[0].department}</th><td data-label="재직">{members.length}명</td>
            {Object.entries(states).map(([state, label]) => {
              const count = members.filter(e => e.state === state).length;
              return <td key={state} data-label={label}><button className="ws-secondary" aria-label={`${members[0].department} ${label} ${count}명`} onClick={() => {
                setWeek(""); setDepartment(id); setDraftDepartment(id); setSearch(""); setStateFilter(state); document.getElementById("employee-list")?.focus();
              }}>{count}명</button></td>;
            })}
            <td data-label="승인 휴가·반차">{members.filter(e => e.onLeave).length}명</td>
          </tr>;
        })}</tbody></table></div> : <p>조회 결과가 없습니다.</p>}</section>}
      <nav className="ws-inline-actions" aria-label="조회 주 이동">
        <button type="button" disabled={busy} onClick={() => setWeek(new Date(Date.parse(data.from) - 7 * 86400000).toISOString().slice(0, 10))}>이전 주</button>
        <strong aria-live="polite">{data.from} ~ {data.to}</strong>
        <button type="button" disabled={busy} onClick={() => setWeek(nextDate(data.to))}>다음 주</button>
        <button type="button" disabled={busy || !week} onClick={() => setWeek("")}>이번 주</button>
      </nav>
      <section className="ws-live-card"><h2>직원별 주간 실근로</h2><p>{data.from} ~ {data.to} · 실제 시각 기준 · 점선은 주 52시간 기준 · 직원 선택 시 같은 주의 출근일 기준 기록으로 이동합니다.</p>
        <TimeBars reference={3120} rows={[...rows].sort((a,b) => b.weekMinutes - a.weekMinutes).map(e => ({ id: e.id, label: e.name, minutes: e.weekMinutes, provisional: e.provisional, href: `/${area}/attendance?${new URLSearchParams({ employeeId: e.id, from: data.from, to: nextDate(data.to) })}` }))} />
      </section>
      <section className="ws-live-card" aria-label="직원별 근무 현황"><h2 id="employee-list" tabIndex={-1}>{area === "admin" ? "전체 직원 근무 현황" : "부서원 근무 현황"}</h2>
        <p>서울 시간 · 월~일 {data.from}~{data.to} · 휴게를 제외한 실제 시각 기준</p>
              <label>이름 검색<input type="search" aria-label="이름 검색" placeholder="이름 검색" value={search} onChange={e => setSearch(e.target.value)} /></label>
{currentWeek && <label>목록 상태<select value={stateFilter} onChange={e => setStateFilter(e.target.value)}><option value="">상태 전체</option>{Object.entries(states).map(([v,label]) => <option key={v} value={v}>{label}</option>)}</select></label>}
        <div className="ws-live-table ws-management-table ws-overview-list"><table><thead><tr><th>직원</th><th>부서</th>{currentWeek && <><th>현재 상태</th><th>오늘 실근로</th></>}<th>조회 주 실근로</th><th>확인 사항</th></tr></thead><tbody>{visible.map(e => <tr key={e.id}><th scope="row"><Link href={`/${area}/attendance?employeeId=${encodeURIComponent(e.id)}&from=${data.from}&to=${nextDate(data.to)}${currentWeek ? `&workDate=${data.today}` : ""}`}>{e.name} →</Link></th><td data-label="부서">{e.department}</td>{currentWeek && <><td data-label="현재 상태">{states[e.state]}{e.onLeave && " · 승인 휴가·반차"}</td><td data-label="오늘 실근로">{duration(e.todayMinutes)}</td></>}<td data-label="조회 주 실근로">{duration(e.weekMinutes)}{e.provisional && " (잠정)"}</td><td data-label="확인 사항">{currentWeek && e.missingDates.length ? `미종료 ${e.missingDates.length}건 · ` : ""}{e.unresolvedDates.length ? <Link href={unresolvedHref(area, e.id, e.unresolvedDates, data)}>계산 미확정 {e.unresolvedDates.length}건 · {e.unresolvedDates.length === 1 ? `${e.unresolvedDates[0]} 확인 →` : "목록 확인 →"}</Link> : "—"}{e.weekMinutes > 3120 && " · 표시 범위 내 52시간 초과"}</td></tr>)}</tbody></table></div>
        {!visible.length && <StatusMessage tone="info">조회 결과가 없습니다.</StatusMessage>}
        <p>월~일은 화면 조회 범위입니다. 주 시작일·경보 정책은 미정이며 진행 중 근무는 잠정 집계합니다.</p>
      </section>
      {area === "admin" && <section className="ws-live-card" aria-label="임금·정산 현황"><h2>임금·정산 현황 · 관리자 전용</h2><p>전체 조직 기준 최근 6개 정산 기간 · 직원별 최신 계산 버전</p>
        {!data.settlements?.length ? <p>등록된 정산 기간이 없습니다.</p> : data.settlements.map(s => <div key={s.id} className="ws-live-settlement"><h3>{s.from}~{s.to} (종료일 제외)</h3><p>상태 {s.status === "FINALIZED" ? "확정" : s.status === "CALCULATED" ? "계산 완료" : "진행 중"} · 계산 {s.calculations}명 · 미확정 {s.unresolved}명</p><p>추가 지급액 {s.additionalPay === null ? "미확정" : `${s.additionalPay}원`} · 총액 {s.totalPay === null ? "미확정" : `${s.totalPay}원`}</p></div>)}
        <p>저장된 계산 대상의 합계입니다. 미등록 직원의 임금은 포함하지 않습니다.</p><Link href="/admin/settlements">정산 목록 보기 →</Link>
      </section>}
      <p className="ws-live-note">마지막 갱신 {dateTime(data.asOf)} · 30초마다 자동 갱신</p>
    </>}
  </div>;
}
