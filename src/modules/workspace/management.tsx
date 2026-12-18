"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SettlementDownload } from "@/modules/reporting/settlement-download";
import { SettlementActions } from "@/modules/settlement/editor";
import { BatchEditor } from "@/modules/payroll/batch-editor";
import { CompensationEditor, type ContractRequest } from "@/modules/payroll/editor";
import { EmployeeCalculate } from "@/modules/payroll/employee-calculate";
import { TimeBars, dailyTotals } from "./time-bars";
import { ScheduleGrid, DepartmentTree, AllocationChart } from "./management-charts";
import { DailyAttendanceChart } from "./daily-attendance-chart";
import type { Action, ConfigurationRequest } from "@/modules/admin-management/editor";
import { ConfigurationDialog } from "@/modules/admin-management/dialog";
import { useSearchParams } from "next/navigation";
import { dashboardRange, dateTime } from "@/modules/dashboard/domain";
import { parseManagementQuery } from "./management-domain";
import { configurationActions, detailSections, displayValue, isTechnicalCell, matchesList, monthRange, nextDate, previousDate, recordQuery, shiftMonth, settlementListTitle, splitCellItems, settlementStatuses, type ListFilters } from "./management-ui";
import { payrollReason } from "@/modules/payroll/reasons";
import { StatusMessage, errorText } from "./feedback";
import { DirectCorrectionEditor } from "@/modules/attendance/direct-correction-editor";
import { ActionDialog } from "./action-dialog";
import type { WorkspaceRoute } from "./routes";
import type { ManagementData, ManagementQuery, ManagementRow, ManagementSection } from "./management-types";

async function loadManagement(area: string, key: string, query: ManagementQuery, signal: AbortSignal): Promise<ManagementData> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  for (const k of ["employeeId", "workDate", "calculationId"] as const) if (query[k]) params.set(k, query[k]!);
  const response = await fetch(`/api/${area}/management/${key}?${params}`, { cache: "no-store", signal });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}
export function WorkspaceManagement({ area, route }: { area: "team" | "admin"; route: WorkspaceRoute }) {
  const params = useSearchParams();
  const organization = route.key === "admin-organization", settings = route.key === "admin-settings";
  const contracts = route.key === "admin-contracts", settlements = route.key === "admin-settlements";
  const holidayMonth = route.key === "admin-calendar", monthly = settlements || holidayMonth;
  const attendance = ["team-attendance", "team-detail", "admin-attendance"].includes(route.key);
  const [editing, setEditing] = useState<ConfigurationRequest | null>(null);
  const [contractRequest, setContractRequest] = useState<ContractRequest>();
  const [query, setQuery] = useState<ManagementQuery>(() => {
    const range = dashboardRange(new Date());
    const linkedMonth = params.get("month");
    const month = monthRange(monthly && linkedMonth && /^20\d{2}-(0[1-9]|1[0-2])$/.test(linkedMonth) ? linkedMonth : range.today.slice(0, 7));
    if (attendance && params.has("from") && params.has("to")) {
      const linked = new URLSearchParams({ from: params.get("from")!, to: params.get("to")! });
      if (params.get("employeeId")) linked.set("employeeId", params.get("employeeId")!);
      try { return parseManagementQuery(linked); } catch { /* Use the default period for invalid links. */ }
    }
    return { ...(area === "team" ? { from: range.from, to: range.upcomingTo } : month), employeeId: params.get("employeeId") ?? undefined };
  });
  const [selection, setSelection] = useState<ManagementQuery | null>(() => {
    const workDate = params.get("workDate"), employeeId = params.get("employeeId");
    if (!workDate || !employeeId) return null;
    try { return parseManagementQuery(new URLSearchParams({ from: workDate, to: nextDate(workDate), workDate, employeeId })); } catch { return null; }
  });
  const [lookupDate, setLookupDate] = useState("");
  // API 조회 범위는 종료일 제외(exclusive)이고 화면 입력은 종료일 포함(inclusive)이다.
  const [from, setFrom] = useState(query.from), [to, setTo] = useState(previousDate(query.to));
  const [month, setMonth] = useState(query.from.slice(0, 7));
  const [employeeId, setEmployeeId] = useState(query.employeeId ?? "");
  const [filters, setFilters] = useState<ListFilters>({ search: "", department: "", status: "" });
  const [draft, setDraft] = useState(filters);
  const [data, setData] = useState<ManagementData>(), [detail, setDetail] = useState<ManagementData>();
  const [error, setError] = useState(""), [detailError, setDetailError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [detailBusy, setDetailBusy] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [filterVersion, setFilterVersion] = useState(0);
  const controller = useRef<AbortController | null>(null), detailController = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null), listHeading = useRef<HTMLHeadingElement>(null);
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const active = new AbortController(); controller.current = active;
    setBusy(true); setError("");
    try { const value = await loadManagement(area, route.key, query, active.signal); if (!active.signal.aborted) setData(value); }
    catch (e) { if (!active.signal.aborted) setError(errorText(e, "조회에 실패했습니다.")); }
    finally { if (!active.signal.aborted) setBusy(false); }
  }, [area, route.key, query]);
  const refreshDetail = useCallback(async () => {
    detailController.current?.abort();
    if (!selection) return;
    const active = new AbortController(); detailController.current = active;
    setDetailBusy(true); setDetailError("");
    try { const value = await loadManagement(area, route.key, selection, active.signal); if (!active.signal.aborted) setDetail(value); }
    catch (e) { if (!active.signal.aborted) { setDetail(undefined); setDetailError(errorText(e, "상세 조회에 실패했습니다.")); } }
    finally { if (!active.signal.aborted) setDetailBusy(false); }
  }, [area, route.key, selection]);
  useEffect(() => { const timer = setTimeout(() => void refresh(), 0); return () => { clearTimeout(timer); controller.current?.abort(); }; }, [refresh]);
  useEffect(() => { const timer = setTimeout(() => void refreshDetail(), 0); return () => { clearTimeout(timer); detailController.current?.abort(); }; }, [refreshDetail]);
  useEffect(() => { if (detail && selection) detailHeading.current?.focus(); }, [detail, selection]);
  const trigger = useRef<HTMLElement | null>(null);
  function selectRecord(record: ManagementRow) {
    if (!selection) trigger.current = document.activeElement as HTMLElement;
    setNotice(""); setDetail(undefined); setSelection(recordQuery(query, record));
  }
  function closeDetail() { detailController.current?.abort(); setSelection(null); setDetail(undefined); setDetailError(""); setDetailBusy(false); (trigger.current?.isConnected ? trigger.current : listHeading.current)?.focus(); trigger.current = null; }
  function apply(event: React.FormEvent, targetMonth = month) {
    event.preventDefault();
    try {
      if (!monthly && !contracts && !organization && !settings && to < from) throw new Error("종료일은 시작일 이후여야 합니다.");
      const range = monthly ? monthRange(targetMonth) : contracts ? { from, to: nextDate(from) } : { from, to: nextDate(to) };
      const next = parseManagementQuery(new URLSearchParams({ ...range, ...(employeeId ? { employeeId } : {}) }));
      setQuery(next); setFilters({ ...draft, search: draft.search.trim() }); setFilterVersion(v => v + 1); setNotice(""); closeDetail();
    } catch (e) { setError(e instanceof Error ? e.message : "조회 조건을 확인하세요."); }
  }
  function moveMonth(delta: number) {
    const target = shiftMonth(month, delta);
    setMonth(target); apply({ preventDefault() {} } as React.FormEvent, target);
  }
  async function recalculate() {
    if (!selection?.employeeId || !selection.workDate || recalculating) return;
    setRecalculating(true); setNotice(""); setDetailError("");
    try {
      const response = await fetch("/api/admin/worktime/recalculate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId: selection.employeeId, from: selection.workDate, to: nextDate(selection.workDate) }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setNotice(result.sessions.length ? "재계산을 완료했습니다. 원본과 이전 버전을 보존했습니다." : "재계산할 세션이 없습니다.");
      await Promise.all([refresh(), refreshDetail()]);
    } catch (e) { setDetailError(errorText(e, "재계산에 실패했습니다.")); }
    finally { setRecalculating(false); }
  }
  const person = data?.employees.find(p => p.id === query.employeeId);
  // 검색 범위가 다른 화면에서만 안내한다. 조회 버튼과 필터의 기본 동작은 문구 없이 드러난다.
  const scopeNote = settings ? "직원·부서 조건은 정책 적용 이력에만 적용됩니다. 정책·근무지는 공통 설정입니다." : organization ? "직원·부서 조건과 검색은 직원·부서 목록에 적용됩니다." : contracts ? "계약 이력은 전체를 표시하고 기준일로 유효 여부를 확인합니다." : "";
  const context = `${person ? `${person.name} · ${person.department}` : "직원 전체"} · ${settings || organization ? "전체 이력" : contracts ? `${query.from} 기준` : holidayMonth ? `${query.from.slice(0, 7)} 조회 월` : settlements ? `${query.from.slice(0, 7)} 정산월` : `${query.from} ~ ${previousDate(query.to)}`}`;
  return <div className="ws-live">
    <div className="ws-page-heading"><h1>{route.title}</h1></div>
    {area === "admin" && (organization || settings) && <ConfigurationDialog request={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    <section className="ws-live-card" aria-label="조회 조건"><form className="ws-live-filters" onSubmit={apply}>
      {monthly ? <><div className="ws-month-nav" role="group" aria-label="월 이동">{holidayMonth && <button className="ws-secondary" type="button" disabled={busy || !month} onClick={() => moveMonth(-1)}>이전 달</button>}<label>{holidayMonth ? "조회 월" : "정산월"}<input type="month" required aria-label={holidayMonth ? "조회 월" : "정산월"} value={month} onChange={e => setMonth(e.target.value)} /></label>{holidayMonth && <button className="ws-secondary" type="button" disabled={busy || !month} onClick={() => moveMonth(1)}>다음 달</button>}{holidayMonth && <button className="ws-secondary" type="button" disabled={busy} onClick={() => { const current = dashboardRange(new Date()).today.slice(0, 7); setMonth(current); apply({ preventDefault() {} } as React.FormEvent, current); }}>오늘</button>}</div></> : !organization && !settings && <>
        <label>{contracts ? "기준일" : "시작일"}<input type="date" required aria-label={contracts ? "기준일" : "시작일"} value={from} onChange={e => setFrom(e.target.value)} /></label>
        {!contracts && <label>종료일<input type="date" required aria-label="종료일" value={to} onChange={e => setTo(e.target.value)} /></label>}
      </>}
      <label>직원<select aria-label="직원" value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">직원 전체</option>{data?.employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label>
      <label>이름·내용 검색<input type="search" maxLength={settlements ? 254 : undefined} aria-label="이름·내용 검색" value={draft.search} onChange={e => setDraft(f => ({ ...f, search: e.target.value }))} /></label>
      <label>부서<select aria-label="부서" value={draft.department} onChange={e => setDraft(f => ({ ...f, department: e.target.value }))}><option value="">전체 부서</option>{data?.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}{data?.employees.some(p => p.departmentId === null) && <option value="unassigned">부서 미배정</option>}</select></label>
      {attendance && <label>상태<select aria-label="상태" value={draft.status} onChange={e => setDraft(f => ({ ...f, status: e.target.value }))}><option value="">상태 전체</option><option value="WORKING">근무 중</option><option value="ON_BREAK">휴게 중</option><option value="FINISHED">퇴근 완료</option><option value="OPEN_SESSION">미종료</option></select></label>}
      {settlements && <label>상태<select aria-label="상태" value={draft.status} onChange={e => setDraft(f => ({ ...f, status: e.target.value }))}><option value="">상태 전체</option>{settlementStatuses.map(status => <option key={status} value={status}>{displayValue(status)}</option>)}</select></label>}
      <button className="ws-primary" type="submit" disabled={busy}>{monthly ? "월 조회" : contracts ? "기준일 조회" : organization || settings ? "조회" : "기간 조회"}</button>
      <button className="ws-secondary" type="button" disabled={busy} onClick={() => void refresh()}>새로고침</button>
    </form>{scopeNote && <p className="ws-live-note">{scopeNote}</p>}
    <p aria-label="적용된 조회 조건">적용됨: {context}{filters.search && ` · 검색: ${filters.search}`}{filters.department && ` · 부서: ${data?.departments.find(d => d.id === filters.department)?.name ?? "부서 미배정"}`}{filters.status && ` · 상태: ${displayValue(filters.status)}`}</p></section>
    {busy && <StatusMessage tone="loading">조회 중입니다.</StatusMessage>}{error && <StatusMessage tone="error" title="조회하지 못했습니다" note={data ? "이전 조회 결과입니다." : undefined} action={<button type="button" onClick={() => void refresh()}>다시 조회</button>}>{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}
    {data && <>
      {settlements && <p className="ws-live-note" aria-label="계산 대상">계산 대상: {person ? `선택 직원 ${person.name} 1명` : "전체 조직"} · {query.from.slice(0, 7)} 정산월{person ? " · 아래 ‘전체 직원 계산’은 조회 직원과 무관하게 조직 전체를 계산합니다." : ""}</p>}
      {settlements && person && <EmployeeCalculate key={`${person.id}:${query.from}`} employeeId={person.id} employeeName={person.name} month={query.from.slice(0, 7)} eligible={person.payrollEligible !== false} onSaved={refresh} />}
      {settlements && <ActionDialog title="전체 직원 계산">{openCount => <BatchEditor key={query.from} month={query.from.slice(0,7)} openCount={openCount} onSaved={refresh}/>}</ActionDialog>}
      {settlements && <SettlementActions month={query.from.slice(0, 7)} calculationId={selection?.calculationId} employeeName={data.employees.find(p => p.id === selection?.employeeId)?.name} finalized={detail?.sections.find(s => s.title === "정산 버전 이력")?.rows.find(r => r.id === selection?.calculationId)?.cells[2] === "FINALIZED"} onSaved={async () => { await Promise.all([refresh(), refreshDetail()]); }} />}
      {contracts && <CompensationEditor key={query.employeeId ?? "all"} employees={data.employees} initialEmployeeId={query.employeeId} request={contractRequest} onSaved={refresh} />}
      {attendance && <p className="ws-live-note">출근일 기준 · 미종료 근무는 잠정 집계합니다. 상세에서 원본·정정·계산 이력을 확인하세요.</p>}
      {route.key.endsWith("calendar") && <p className="ws-live-note">공통 캘린더에 등록된 날은 전 직원의 휴일입니다. 그 외 토·일은 휴무일, 평일은 근무일입니다.</p>}
      {attendance && query.employeeId && <form className="ws-live-filters" onSubmit={event => {
        event.preventDefault();
        try {
          const target = parseManagementQuery(new URLSearchParams({ from: lookupDate, to: nextDate(lookupDate), workDate: lookupDate, employeeId: query.employeeId! }));
          if (!selection) trigger.current = document.activeElement as HTMLElement;
          setDetail(undefined); setNotice(""); setSelection(target);
        } catch { setError("근무일을 확인하세요."); }
      }}><label>상세 조회 근무일<input type="date" value={lookupDate} onChange={event => setLookupDate(event.target.value)} required /></label><button type="submit">근무일 상세 열기</button></form>}
      {area === "admin" && organization && <div className="ws-inline-actions" aria-label="등록"><button className="ws-primary" type="button" onClick={() => setEditing({ action: "employee.create", departmentId: filters.department && filters.department !== "unassigned" ? filters.department : undefined })}>직원 등록</button><button className="ws-secondary" type="button" onClick={() => setEditing({ action: "department.save" })}>부서 등록</button></div>}
      <h2 ref={listHeading} tabIndex={-1} className="ws-list-heading">{route.label} <span className="ws-count">{data.sections.find(s => !detailSections.has(s.title))?.rows.length ?? 0}건</span></h2>
      <div className={`ws-section-stack${organization ? " ws-org" : ""}`} aria-busy={busy} inert={busy}>
      {route.key.endsWith("calendar") && <ScheduleGrid key={data.from + data.to} data={data} filters={filters} employeeId={query.employeeId} edit={area === "admin" ? refresh : undefined} />}
      {organization && <DepartmentTree rows={data.sections.find(s => s.title === "부서 정보")?.rows ?? []} onSelect={department => { setFilters(f => ({ ...f, department })); setDraft(f => ({ ...f, department })); setFilterVersion(v => v + 1); }} />}
      {area === "team" && attendance && !query.employeeId && <section className="ws-live-card"><h2>날짜별 전체 실근로</h2><p>조회 조건에 맞는 직원의 출근일 기준 합계</p><TimeBars rows={dailyTotals((data.sections.find(s => s.title === "근무일별 기록")?.rows ?? []).filter(r => matchesList(r, filters, data.employees)).map(r => ({ date: r.workDate!, minutes: r.actualMinutes!, provisional: !!r.provisional })))}/></section>}
      {data.sections.filter(s => !detailSections.has(s.title)).map(section => section.title === "일별 집계" ? query.employeeId && <DailyAttendanceChart key={section.title} rows={section.rows} onSelect={selectRecord} /> : <ManagementTable key={`${route.key}-${section.title}-${filterVersion}`} section={section} rows={section.rows.filter(row => matchesList(row, { ...filters, status: section.title === "근무일별 기록" || section.title === settlementListTitle ? filters.status : "" }, data.employees))} onSelect={selectRecord} summarizeIssues={settlements && section.title === settlementListTitle} rowAction={contracts && section.title === "기준일 계약 상태" ? row => ({ label: row.cells[1] === "기준일 유효 계약 없음" ? "계약 등록" : "새 버전 등록", onClick: () => setContractRequest(r => ({ employeeId: row.employeeId!, nonce: (r?.nonce ?? 0) + 1 })) }) : undefined} actions={settlements && section.title === settlementListTitle ? <SettlementDownload key={filterVersion} month={query.from.slice(0, 7)} employeeId={query.employeeId} filters={filters} disabled={busy || !!error || data.from !== query.from || !section.rows.some(row => matchesList(row, filters, data.employees))} /> : undefined} onEdit={area === "admin" && (organization || settings) ? request => setEditing(request.action === "policy.assign" || request.action === "department.assign" ? { ...request, employeeId: request.employeeId ?? query.employeeId } : request) : undefined} />)}
      </div>
    </>}
    {selection && <section className="ws-detail-panel" aria-label="선택 기록 상세">
      <div className="ws-panel-heading"><h2 ref={detailHeading} tabIndex={-1}>{selection.workDate ? `선택 근무일 ${selection.workDate}` : "선택 정산 상세"}</h2><button className="ws-secondary" type="button" onClick={closeDetail}>닫기</button></div>
      <p>{(detail ?? data)?.employees.find(p => p.id === selection.employeeId)?.name}{selection.workDate ? ` · ${selection.workDate}` : ""}</p>
      {detailBusy && <StatusMessage tone="loading">상세 조회 중입니다.</StatusMessage>}{detailError && <StatusMessage tone="error" title="상세를 조회하지 못했습니다" action={<button type="button" onClick={() => void refreshDetail()}>상세 다시 조회</button>}>{detailError}</StatusMessage>}
      <div className="ws-inline-actions">{area === "admin" && attendance && <button disabled={detailBusy || recalculating} onClick={() => void recalculate()}>선택 근무일 재계산</button>}{area === "team" && route.key !== "team-detail" && <Link href={`/team/attendance/detail?employeeId=${encodeURIComponent(selection.employeeId ?? "")}&workDate=${selection.workDate}`}>근태 상세 페이지 →</Link>}</div>
      {attendance && detail?.correctionTarget && selection.employeeId && selection.workDate && <ActionDialog
        key={`${selection.employeeId}:${selection.workDate}`}
        title={detail.correctionTarget.hasSession ? "직권 정정" : "누락 근무 등록"}>
        <DirectCorrectionEditor employeeId={selection.employeeId} workDate={selection.workDate} canViewPayroll={area === "admin"} onSaved={async () => { await Promise.all([refresh(), refreshDetail()]); }} />
      </ActionDialog>}
      {attendance && detail && (() => { const record = detail.sections.find(s => s.title === "근무일별 기록")?.rows.find(r => r.workDate === selection.workDate && r.employeeId === selection.employeeId); if (!record) return <StatusMessage tone="info">선택한 근무일의 근무 기록이 없습니다.</StatusMessage>; const reasons = record.cells[7]; return <section className="ws-live-card" aria-label="계산 요약"><div className="ws-result-head"><span className="ws-chip">{displayValue(record.cells[4])}</span><Cell value={record.cells[5]} column="계산 상태" /><span>실근로 {record.cells[2]} · 휴게 {record.cells[3]} · 계산 {record.cells[6]}</span></div>{reasons !== "—" && <><h3>미확정 사유</h3><Cell value={reasons} column="미확정 사유" />{area === "admin" && <Link href="/admin/settings">근무 설정에서 정책 확인 →</Link>}</>}</section>; })()}
      {settlements && <AllocationChart row={detail?.sections.find(s => s.title === "정산 버전 이력")?.rows.find(r => r.id === selection.calculationId)} />}
      {attendance && detail && <section className="ws-live-card"><h3>원본 근무 타임라인</h3><ol className="ws-event-line">{detail.sections.find(s => s.title === "원본 이벤트")?.rows.map(r => <li key={r.id}><time>{r.cells[0]}</time> <span className="ws-chip">{displayValue(r.cells[2])}</span></li>)}</ol></section>}
      {detail?.sections.filter(s => detailSections.has(s.title)).sort((x, y) => detailRank(x.title) - detailRank(y.title)).map(section => <ManagementTable key={section.title} section={section} rows={section.rows} onSelect={selectRecord} />)}
    </section>}
    {data && <p className="ws-live-note ws-live-asof">마지막 갱신 {dateTime(data.asOf)}</p>}
  </div>;
}
const detailOrder = ["근로 구간", "원본 이벤트", "정정 신청·처리", "정정 이력", "계산 버전 이력", "적용 정책"];
const detailRank = (title: string) => { const i = detailOrder.indexOf(title); return i < 0 ? detailOrder.length : i; };
function Cell({ value, column, summary }: { value: string; column: string; summary?: boolean }) {
  const items = splitCellItems(column, value);
  if (items && summary) return <span className="ws-chip ws-chip-warn">있음 · {items.length}건</span>;
  if (items) {
    const show = column === "미확정 사유" ? payrollReason : (item: string) => item;
    const head = items.slice(0, 3), rest = items.slice(3);
    return <><ul className="ws-reason-list">{head.map((item, i) => <li key={i}>{show(item)}</li>)}</ul>{rest.length > 0 && <details><summary>나머지 {rest.length}건 보기</summary><ul className="ws-reason-list">{rest.map((item, i) => <li key={i}>{show(item)}</li>)}</ul></details>}</>;
  }
  if (column === "계산 상태") return <span className={`ws-chip ${value === "계산 완료" ? "ws-chip-ok" : value === "미확정" ? "ws-chip-warn" : ""}`}>{value}</span>;
  const technical = isTechnicalCell(column, value);
  if (technical) return <details><summary>기술 상세 보기</summary><pre className="ws-live-json">{value}</pre></details>;
  return <>{displayValue(value)}</>;
}
function ManagementTable({ section, rows, onSelect, onEdit, actions, summarizeIssues, rowAction }: { rowAction?: (row: ManagementRow) => { label: string; onClick: () => void }; actions?: React.ReactNode; summarizeIssues?: boolean; section: ManagementSection; rows: ManagementRow[]; onSelect: (row: ManagementRow) => void; onEdit?: (request: ConfigurationRequest) => void }) {
  const panelActions: Partial<Record<string, Action>> = { "직원 목록": "employee.create", "부서 정보": "department.save", "근무 정책": "policy.create", "근무지·접속 검증": "workplace.save", "정책 적용 이력": "policy.assign" };
  const action = panelActions[section.title], labels = configurationActions[section.title];
  const editable = Boolean(onEdit && action);
  const editRow = (row: ManagementRow): ConfigurationRequest => action === "employee.create" ? { action: "employee.save", id: row.id } : action === "policy.assign" ? { action, id: row.id, employeeId: row.employeeId } : { action: action!, id: row.id };
  const [page, setPage] = useState(0);
  const [contractStatus, setContractStatus] = useState("");
  const allRows = rows;
  if (contractStatus) rows = rows.filter(r => r.cells[1] === contractStatus);
  const max = Math.max(0, Math.ceil(rows.length / 30) - 1), current = Math.min(page, max);
  const actionable = rows.some(r => r.workDate && r.employeeId || r.calculationId);
  const compact = section.title === "근무 정책";
  const columns = compact ? section.columns.slice(0, 6) : section.columns;
  return <section className="ws-live-card" aria-label={section.title}><div className="ws-panel-heading"><h2>{section.title}</h2>{editable && !["직원 목록", "부서 정보"].includes(section.title) && <button type="button" onClick={() => onEdit?.({ action: action! })}>{labels.add}</button>}</div>{actions}<p>{rows.length}건</p>
    {section.title === "기준일 계약 상태" && <div className="ws-inline-actions">{["", "기준일 유효 계약 없음", "월 고정급여·기준시간(또는 종전 연장 시급) 미확정", "기준일 유효"].map(status => <button key={status} aria-pressed={status === contractStatus} onClick={() => { setContractStatus(status); setPage(0); }}>{status || "전체"} {allRows.filter(r => !status || r.cells[1] === status).length}명</button>)}</div>}
    {rows.length ? <><div className="ws-live-table ws-management-table"><table><thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}{compact && <th scope="col">세부 설정</th>}{actionable && <th scope="col">상세</th>}{rowAction && <th scope="col">처리</th>}{editable && <th scope="col">관리</th>}</tr></thead><tbody>{rows.slice(current * 30, (current + 1) * 30).map(r => <tr key={r.id}>{r.cells.slice(0, columns.length).map((c, i) => <td key={i} data-label={columns[i]}><Cell value={c} column={columns[i]} summary={summarizeIssues} /></td>)}{compact && <td data-label="세부 설정"><details><summary>근무·임금 설정 보기</summary><h3>정책 버전별 적용 이력</h3><ol className="ws-event-line">{section.rows.filter(version => version.cells[0] === r.cells[0]).map((version,i,versions) => <li key={version.id}>v{version.cells[1]} · {version.cells[2]}{versions[i+1] && <p>이전 버전에서 변경된 항목 · {section.columns.slice(3).filter((_,k) => version.cells[k+3] !== versions[i+1].cells[k+3]).join(", ") || "없음"}</p>}</li>)}</ol><dl>{r.cells.slice(columns.length).map((c, i) => <div key={i}><dt>{section.columns[i + columns.length]}</dt><dd><Cell value={c} column={section.columns[i + columns.length]} /></dd></div>)}</dl></details></td>}{rowAction && <td data-label="처리">{(() => { const act = rowAction(r); return <button type="button" className="ws-secondary" aria-label={`${r.cells[0]} ${act.label}`} onClick={act.onClick}>{act.label}</button>; })()}</td>}{actionable && <td data-label="상세">{(r.workDate && r.employeeId || r.calculationId) && <button onClick={() => onSelect(r)} aria-label={`${r.cells[0]} ${r.workDate ?? "정산"} 선택`}>상세 보기</button>}</td>}{editable && <td data-label="관리"><div className="ws-inline-actions">{action !== "policy.create" && <button type="button" aria-label={`${r.cells[0]} ${labels.edit}`} onClick={() => onEdit?.(editRow(r))}>{labels.edit}</button>}{action === "policy.create" && <><button type="button" aria-label={`${r.cells[0]} v${r.cells[1]} 새 버전 생성`} onClick={() => onEdit?.({ action: "policy.create", id: r.id })}>새 버전 생성</button><button type="button" aria-label={`${r.cells[0]} v${r.cells[1]} 정책 수정`} onClick={() => onEdit?.({ action: "policy.update", id: r.id })}>정책 수정</button><button type="button" aria-label={`${r.cells[0]} v${r.cells[1]} 정책 삭제`} onClick={() => onEdit?.({ action: "policy.delete", id: r.id })}>정책 삭제</button></>}{action === "department.save" && <button type="button" aria-label={`${r.cells[0]} 직원 배치`} onClick={() => onEdit?.({ action: "department.assign", departmentId: r.id })}>직원 배치</button>}</div></td>}</tr>)}</tbody></table></div>{max > 0 && <div className="ws-inline-actions"><button disabled={current === 0} onClick={() => setPage(current - 1)}>이전</button><span>{current + 1}/{max + 1} 페이지</span><button disabled={current === max} onClick={() => setPage(current + 1)}>다음</button></div>}</> : <p>조회 결과가 없습니다.</p>}
  </section>;
}
