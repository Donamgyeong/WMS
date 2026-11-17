"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarEditor } from "@/modules/calendar/editor";
import { PayrollCalculationEditor } from "@/modules/payroll/calculation-editor";
import { CompensationEditor } from "@/modules/payroll/editor";
import { DailyAttendanceChart } from "./daily-attendance-chart";
import type { Action, ConfigurationRequest } from "@/modules/admin-management/editor";
import { ConfigurationDialog } from "@/modules/admin-management/dialog";
import { useSearchParams } from "next/navigation";
import { dashboardRange } from "@/modules/dashboard/domain";
import { parseManagementQuery } from "./management-domain";
import { configurationActions, detailSections, displayValue, matchesList, monthRange, nextDate, recordQuery, type ListFilters } from "./management-ui";
import { payrollReason } from "@/modules/payroll/reasons";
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
  const attendance = ["team-attendance", "team-detail", "admin-attendance"].includes(route.key);
  const [editing, setEditing] = useState<ConfigurationRequest | null>(null);
  const [query, setQuery] = useState<ManagementQuery>(() => {
    const range = dashboardRange(new Date());
    const month = monthRange(range.today.slice(0, 7));
    return { ...(area === "team" ? { from: range.from, to: range.upcomingTo } : month), employeeId: params.get("employeeId") ?? undefined };
  });
  const [selection, setSelection] = useState<ManagementQuery | null>(() => {
    const workDate = params.get("workDate"), employeeId = params.get("employeeId");
    if (!workDate || !employeeId) return null;
    try { return parseManagementQuery(new URLSearchParams({ from: workDate, to: nextDate(workDate), workDate, employeeId })); } catch { return null; }
  });
  const [from, setFrom] = useState(query.from), [to, setTo] = useState(query.to);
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
    catch (e) { if (!active.signal.aborted) setError(e instanceof Error ? e.message : "조회에 실패했습니다."); }
    finally { if (!active.signal.aborted) setBusy(false); }
  }, [area, route.key, query]);
  const refreshDetail = useCallback(async () => {
    detailController.current?.abort();
    if (!selection) return;
    const active = new AbortController(); detailController.current = active;
    setDetailBusy(true); setDetailError("");
    try { const value = await loadManagement(area, route.key, selection, active.signal); if (!active.signal.aborted) setDetail(value); }
    catch (e) { if (!active.signal.aborted) { setDetail(undefined); setDetailError(e instanceof Error ? e.message : "상세 조회에 실패했습니다."); } }
    finally { if (!active.signal.aborted) setDetailBusy(false); }
  }, [area, route.key, selection]);
  useEffect(() => { const timer = setTimeout(() => void refresh(), 0); return () => { clearTimeout(timer); controller.current?.abort(); }; }, [refresh]);
  useEffect(() => { const timer = setTimeout(() => void refreshDetail(), 0); return () => { clearTimeout(timer); detailController.current?.abort(); }; }, [refreshDetail]);
  useEffect(() => { if (detail && selection) detailHeading.current?.focus(); }, [detail, selection]);
  function selectRecord(record: ManagementRow) {
    setNotice(""); setDetail(undefined); setSelection(recordQuery(query, record));
  }
  function closeDetail() { detailController.current?.abort(); setSelection(null); setDetail(undefined); setDetailError(""); setDetailBusy(false); listHeading.current?.focus(); }
  function apply(event: React.FormEvent) {
    event.preventDefault();
    try {
      const range = settlements ? monthRange(month) : contracts ? { from, to: nextDate(from) } : { from, to };
      const next = parseManagementQuery(new URLSearchParams({ ...range, ...(employeeId ? { employeeId } : {}) }));
      setQuery(next); setFilters(draft); setFilterVersion(v => v + 1); setNotice(""); closeDetail();
    } catch (e) { setError(e instanceof Error ? e.message : "조회 조건을 확인하세요."); }
  }
  async function recalculate() {
    if (!selection?.employeeId || !selection.workDate || recalculating) return;
    setRecalculating(true); setNotice(""); setDetailError("");
    try {
      const response = await fetch("/api/admin/worktime/recalculate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId: selection.employeeId, from: selection.workDate, to: nextDate(selection.workDate) }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setNotice(result.sessions.length ? "재계산을 완료했습니다. 원본과 이전 버전을 보존했습니다." : "재계산할 세션이 없습니다.");
      await Promise.all([refresh(), refreshDetail()]);
    } catch (e) { setDetailError(e instanceof Error ? e.message : "재계산에 실패했습니다."); }
    finally { setRecalculating(false); }
  }
  const person = data?.employees.find(p => p.id === query.employeeId);
  const context = `${person ? `${person.name} · ${person.department}` : "직원 전체"} · ${settings || organization ? "전체 이력" : contracts ? `${query.from} 기준` : settlements ? `${query.from.slice(0, 7)} 정산월` : `${query.from} ~ ${query.to} (종료일 제외)`}`;
  return <div className="ws-live">
    <div className="ws-page-heading"><p className="ws-live-eyebrow">{area === "admin" ? "ADMIN" : "TEAM"} WORKSPACE</p><h1>{route.title}</h1><p>서울 시간 기준</p></div>
    {area === "admin" && (organization || settings) && <ConfigurationDialog request={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    <section className="ws-live-card" aria-label="조회 조건"><form className="ws-live-filters" onSubmit={apply}>
      {settlements ? <label>정산월<input type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label> : !organization && !settings && <>
        <label>{contracts ? "기준일" : "시작일"}<input type="date" required aria-label={contracts ? "기준일" : "시작일"} value={from} onChange={e => setFrom(e.target.value)} /></label>
        {!contracts && <label>종료일 (제외)<input type="date" required aria-label="종료일" value={to} onChange={e => setTo(e.target.value)} /></label>}
      </>}
      <label>직원<select aria-label="직원" value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">직원 전체</option>{data?.employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label>
      <label>이름·내용 검색<input type="search" aria-label="이름·내용 검색" value={draft.search} onChange={e => setDraft(f => ({ ...f, search: e.target.value }))} /></label>
      <label>부서<select aria-label="부서" value={draft.department} onChange={e => setDraft(f => ({ ...f, department: e.target.value }))}><option value="">전체 부서</option>{data?.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}{data?.employees.some(p => p.departmentId === null) && <option value="unassigned">부서 미배정</option>}</select></label>
      {attendance && <label>상태<select aria-label="상태" value={draft.status} onChange={e => setDraft(f => ({ ...f, status: e.target.value }))}><option value="">상태 전체</option><option value="WORKING">근무 중</option><option value="ON_BREAK">휴게 중</option><option value="FINISHED">퇴근 완료</option><option value="OPEN_SESSION">미종료</option></select></label>}
      <button className="ws-primary" type="submit" disabled={busy}>{settlements ? "월 조회" : contracts ? "기준일 조회" : organization || settings ? "조회" : "기간 조회"}</button>
      <button className="ws-secondary" type="button" disabled={busy} onClick={() => void refresh()}>적용 조건 새로고침</button>
    </form><p>조건을 입력한 뒤 조회를 누르세요. 직원·부서는 직원 연결 목록에 적용하고, 내용 검색은 목록에만 적용합니다. 선택 기록의 상세 근거는 검색하지 않습니다.</p>
    <p aria-label="적용된 조회 조건">적용됨: {context}{filters.search && ` · 검색: ${filters.search}`}{filters.department && ` · 부서: ${data?.departments.find(d => d.id === filters.department)?.name ?? "부서 미배정"}`}{filters.status && ` · 상태: ${displayValue(filters.status)}`}</p></section>
    {busy && <p role="status">조회 중입니다.</p>}{error && <p role="alert">{error}{data && " 이전 조회 결과입니다."}</p>}{notice && <p role="status">{notice}</p>}
    {data && <>
      {route.key === "admin-calendar" && <ActionDialog title="휴일·개인 일정 등록·변경"><CalendarEditor onSaved={refresh} employeeId={query.employeeId} /></ActionDialog>}
      {settlements && <ActionDialog title="월 임금 계산"><PayrollCalculationEditor key={`${query.employeeId}-${query.from}`} employees={data.employees} initialEmployeeId={query.employeeId} initialMonth={query.from.slice(0, 7)} onSaved={refresh} /></ActionDialog>}
      {contracts && <CompensationEditor key={query.employeeId ?? "all"} employees={data.employees} initialEmployeeId={query.employeeId} onSaved={refresh} />}
      {attendance && <p className="ws-live-note">출근일 기준 · 미종료 근무는 잠정 집계합니다. 상세에서 원본·정정·계산 이력을 확인하세요.</p>}
      {route.key.endsWith("calendar") && <p className="ws-live-note">휴일은 직원별 캘린더 배정 기간에 적용합니다. 토·일을 자동 휴일로 취급하지 않습니다.</p>}
      {contracts && <p className="ws-live-note">시급·계약은 전체 이력을 표시하고 기준일로 유효 여부를 확인합니다.</p>}
      {settings && <p className="ws-live-note">정책·근무지는 공통 설정입니다. 직원·부서 조건은 정책 배정 목록에만 적용합니다.</p>}
      <h2 ref={listHeading} tabIndex={-1} className="ws-list-heading">조회 목록</h2>
      <div className="ws-section-stack" aria-busy={busy} inert={busy}>
      {data.sections.filter(s => !detailSections.has(s.title)).map(section => section.title === "일별 집계" ? query.employeeId && <DailyAttendanceChart key={section.title} rows={section.rows} onSelect={selectRecord} /> : <ManagementTable key={`${route.key}-${section.title}-${filterVersion}`} section={section} rows={section.rows.filter(row => matchesList(row, { ...filters, status: section.title === "근무일별 기록" ? filters.status : "" }, data.employees))} onSelect={selectRecord} onEdit={area === "admin" && (organization || settings) ? setEditing : undefined} />)}
      </div>
    </>}
    {selection && <section className="ws-detail-panel" aria-label="선택 기록 상세">
      <div className="ws-panel-heading"><h2 ref={detailHeading} tabIndex={-1}>{selection.workDate ? `선택 근무일 ${selection.workDate}` : "선택 정산 상세"}</h2><button className="ws-secondary" type="button" onClick={closeDetail}>상세 닫기 · 목록으로</button></div>
      <p>{(detail ?? data)?.employees.find(p => p.id === selection.employeeId)?.name} · 목록의 검색 조건과 별도로 상세 근거를 표시합니다.</p>
      {detailBusy && <p role="status">상세 조회 중입니다.</p>}{detailError && <p role="alert">{detailError}<button className="ws-secondary" onClick={() => void refreshDetail()}>상세 다시 조회</button></p>}
      <div className="ws-inline-actions">{area === "admin" && attendance && <button disabled={detailBusy || recalculating} onClick={() => void recalculate()}>선택 근무일 재계산</button>}{area === "team" && route.key !== "team-detail" && <Link href={`/team/attendance/detail?employeeId=${encodeURIComponent(selection.employeeId ?? "")}&workDate=${selection.workDate}`}>근태 상세 페이지 →</Link>}</div>
      {detail?.sections.filter(s => detailSections.has(s.title)).map(section => <ManagementTable key={section.title} section={section} rows={section.rows} onSelect={selectRecord} />)}
    </section>}
    {data && <><details className="ws-live-note" aria-label="미구현 기능"><summary>지원 범위와 미구현 기능</summary><ul>{data.unavailable.map(item => <li key={item}>{item}</li>)}</ul></details>
    <p className="ws-live-note">실제 DB 조회 · {new Date(data.asOf).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} 기준</p></>}
  </div>;
}
function Cell({ value, column }: { value: string; column: string }) {
  if (column === "미확정 사유" && value !== "—") {
    let reasons: string[];
    try { const parsed: unknown = JSON.parse(value); reasons = Array.isArray(parsed) ? parsed.map(String) : [value]; } catch { reasons = value.split(", "); }
    return <ul className="ws-reason-list">{reasons.map((reason, i) => <li key={i}>{payrollReason(reason)}</li>)}</ul>;
  }
  const technical = /ID|스냅샷|등록 정책 설정|요청 변경|변경 내용/.test(column) || value.startsWith("{") || value.startsWith("[");
  if (technical) return <details><summary>기술 상세 보기</summary><pre className="ws-live-json">{value}</pre></details>;
  return <>{displayValue(value)}</>;
}
function ManagementTable({ section, rows, onSelect, onEdit }: { section: ManagementSection; rows: ManagementRow[]; onSelect: (row: ManagementRow) => void; onEdit?: (request: ConfigurationRequest) => void }) {
  const panelActions: Partial<Record<string, Action>> = { "직원 목록": "employee.create", "부서 정보": "department.save", "근무 정책": "policy.create", "근무지·접속 검증": "workplace.save", "정책 적용 이력": "policy.assign" };
  const action = panelActions[section.title], labels = configurationActions[section.title];
  const editable = Boolean(onEdit && action);
  const editRow = (row: ManagementRow): ConfigurationRequest => action === "employee.create" ? { action: "employee.save", id: row.id } : action === "policy.create" ? { action, name: row.cells[0] } : action === "policy.assign" ? { action, id: row.id, employeeId: row.employeeId } : { action: action!, id: row.id };
  const [page, setPage] = useState(0);
  const max = Math.max(0, Math.ceil(rows.length / 30) - 1), current = Math.min(page, max);
  const actionable = rows.some(r => r.workDate && r.employeeId || r.calculationId);
  const compact = section.title === "근무 정책";
  const columns = compact ? section.columns.slice(0, 3) : section.columns;
  return <section className="ws-live-card" aria-label={section.title}><div className="ws-panel-heading"><h2>{section.title}</h2>{editable && <button type="button" onClick={() => onEdit?.({ action: action! })}>{labels.add}</button>}</div><p>{rows.length}건</p>
    {rows.length ? <><div className="ws-live-table"><table><thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}{compact && <th scope="col">세부 설정</th>}{actionable && <th scope="col">상세</th>}{editable && <th scope="col">관리</th>}</tr></thead><tbody>{rows.slice(current * 30, (current + 1) * 30).map(r => <tr key={r.id}>{r.cells.slice(0, columns.length).map((c, i) => <td key={i}><Cell value={c} column={columns[i]} /></td>)}{compact && <td><details><summary>근무·임금 설정 보기</summary><dl>{r.cells.slice(3).map((c, i) => <div key={i}><dt>{section.columns[i + 3]}</dt><dd><Cell value={c} column={section.columns[i + 3]} /></dd></div>)}</dl></details></td>}{actionable && <td>{(r.workDate && r.employeeId || r.calculationId) && <button onClick={() => onSelect(r)} aria-label={`${r.cells[0]} ${r.workDate ?? "정산"} 선택`}>상세 보기</button>}</td>}{editable && <td><button type="button" aria-label={`${r.cells[0]} ${labels.edit}`} onClick={() => onEdit?.(editRow(r))}>{labels.edit}</button></td>}</tr>)}</tbody></table></div>{max > 0 && <div className="ws-inline-actions"><button disabled={current === 0} onClick={() => setPage(current - 1)}>이전</button><span>{current + 1}/{max + 1} 페이지</span><button disabled={current === max} onClick={() => setPage(current + 1)}>다음</button></div>}</> : <p>조회 결과가 없습니다.</p>}
  </section>;
}
