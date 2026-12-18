"use client";
import { useCallback, useEffect, useState } from "react";
import { hourUnitLabels, hoursToMinutes, isHourUnit, minutesToHours } from "@/modules/policy/units";
import { basePolicyFields, choices, numberSettings, decimalSettings, defaultSettings, workPolicyDefaults, DEFAULT_REST_WEEKDAYS, DEFAULT_WEEKLY_HOLIDAY_WEEKDAYS, weekdayLabels } from "@/modules/policy/settings";
import { policyFieldGroups } from "./policy-field-groups";
import { LocationPicker } from "./location-picker";
import { roleLabel } from "@/modules/identity/role-labels";
import type { Configuration } from "./service";
import { FieldRows, StatusMessage, errorText } from "@/modules/workspace/feedback";
type Fields = Record<string, string>;
/** 미정 선택지는 제공하지 않으므로 값이 없거나 미정인 기존 정책은 첫 구체 선택지로 표시한다. */
export function policyChoice(key: keyof typeof choices, value?: string) {
  const options = Object.keys(choices[key].options).filter(v => v !== "UNDECIDED");
  const documented = workPolicyDefaults[key];
  return value && options.includes(value) ? value : typeof documented === "string" && options.includes(documented) ? documented : options[0];
}
/** 필드 문자열을 주휴 요일 배열로 바꾼다. 값이 없으면 문서 기본값(일요일)이다. */
export function weeklyHolidayValues(value?: string) {
  return value === undefined ? [...DEFAULT_WEEKLY_HOLIDAY_WEEKDAYS] : value.split(",").filter(Boolean).map(Number);
}
/** 필드 문자열("0,6")을 휴무 요일 배열로 바꾼다. 값이 없으면 종전 규칙(토·일)이다. */
export function restWeekdayValues(value?: string) {
  return value === undefined ? [...DEFAULT_REST_WEEKDAYS] : value.split(",").filter(Boolean).map(Number);
}
const actions = {
  "department.assign": "부서에 직원 배치",
  "department.save": "부서 등록·수정",
  "employee.create": "직원 계정 발급",
  "employee.save": "직원 정보·권한 수정",
  "employee.status": "계정 활성 상태 변경",
  "password.reset": "임시 비밀번호 재설정",
  "workplace.save": "근무지 등록·수정",
  "policy.create": "정책 새 버전 생성",
  "policy.update": "정책 수정",
  "policy.delete": "정책 삭제",
  "policy.assign": "직원 정책 배정",
};
export type Action = keyof typeof actions;
export type ConfigurationRequest = { action: Action; id?: string; departmentId?: string; employeeId?: string; workPolicyId?: string };
export function ConfigurationEditor({ request, onSaved }: { request: ConfigurationRequest; onSaved: () => Promise<void> }) {
  const [completed, setCompleted] = useState(false);
  const [data, setData] = useState<Configuration>();
  const [action, setAction] = useState<Action>(request.action);
  const [fields, setFields] = useState<Fields>({});
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const assigning = action === "policy.assign" || action === "department.assign";
  const [review, setReview] = useState<{key:string;revision:string;summary:string[];settlementMonths:{month:string;finalized:boolean}[]}>();
  const updatingPolicy = action === "policy.update";
  const deletingPolicy = action === "policy.delete";
  const policies = data?.policies.filter(p => !p.archivedAt) ?? [];
  const historic = fields.effectiveFrom && fields.effectiveFrom <= new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"});
  const overlappingPolicy = action === "policy.create" && historic ? policies.find(p =>
    p.name === fields.name?.trim() && p.effectiveFrom <= fields.effectiveFrom && (!p.effectiveTo || p.effectiveTo > fields.effectiveFrom)
  ) : undefined;
  const retro = Boolean(overlappingPolicy || ((action === "policy.assign" || updatingPolicy) && historic));
  const reviewKey = JSON.stringify([fields,selected,data?.revision]);
  const reviewed = review?.key === reviewKey;
  const load = useCallback(async () => {
    const response = await fetch("/api/admin/configuration", { cache: "no-store" });
    if (!response.ok) throw new Error((await response.json()).error);
    const result: Configuration = await response.json();
    if ((request.action === "policy.update" || request.action === "policy.delete") && !result.policies.some(policy => policy.id === request.id && !policy.archivedAt)) throw new Error("정책을 찾을 수 없습니다.");
    setData(result);
    const initial = request.employeeId ?? (request.action === "policy.assign" ? result.assignments.find(a => a.id === request.id)?.employeeId : undefined);
    setSelected(initial && result.people.some(p => p.active && p.id === initial && (request.action !== "department.assign" || p.departmentId !== request.departmentId)) ? [initial] : []);
    setSearch("");
    setFields({ ...targetFields(result, request.action, request.id ?? ""), ...(request.employeeId ? { employeeId: request.employeeId } : {}), ...(request.workPolicyId ? { workPolicyId: request.workPolicyId } : {}) });
  }, [request]);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);
  const set = (key: string, value: string) => setFields(f => ({ ...f, [key]: value }));
  const input = (key: string, label: string, type = "text", required = false) => <label>{label}<input name={key} type={type} required={required} value={fields[key] ?? ""} onChange={e => set(key, e.target.value)} autoComplete={type === "password" ? "new-password" : "off"} maxLength={type === "password" ? 128 : 254} /></label>;
  const options = (key: string, label: string, rows: { id: string; name: string }[], required = false) => <label>{label}<select name={key} required={required} value={fields[key] ?? ""} onChange={e => set(key, e.target.value)}><option value="">{required ? "선택하세요" : "없음"}</option>{rows.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>;
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!data || busy || completed) return;
    setBusy(true); setError(""); setMessage("");
    const body: Record<string, unknown> = { ...fields, id: fields.id || undefined, action, revision: data.revision };
    if (overlappingPolicy) body.effectiveTo = overlappingPolicy.effectiveTo;
    if (retro) Object.assign(body, reviewed ? { review:review?.revision } : { preview:true });
    if (assigning) {
      body.employeeIds = selected;
      delete body.employeeId;
      if (action === "department.assign") body.departmentId = request.departmentId;
    }
    if (action.startsWith("employee.") && action !== "employee.status") {
      body.roles = (fields.roles ?? "EMPLOYEE").split(",").filter(Boolean);
      body.departmentIds = (fields.roles ?? "EMPLOYEE").split(",").includes("MANAGER") ? (fields.departmentIds ?? "").split(",").filter(Boolean) : [];
    }
    if (action === "policy.create" || updatingPolicy) body.settings = Object.fromEntries(Object.entries(defaultSettings).map(([key, value]) => [key, key === "restWeekdays" ? restWeekdayValues(fields["policy.restWeekdays"]) : key === "weeklyHolidayWeekdays" ? weeklyHolidayValues(fields["policy.weeklyHolidayWeekdays"]) : key in choices ? policyChoice(key as keyof typeof choices, fields[`policy.${key}`]) : fields[`policy.${key}`] ?? value]));
    if (action === "employee.status") body.active = fields.active === "true";
    if (action === "workplace.save") body.networks = (fields.networks ?? "").split(/\s+/).filter(Boolean);
    try {
      const response = await fetch("/api/admin/configuration", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (retro && !reviewed) {
        if (!result.preview) throw new Error("소급 영향을 불러오지 못했습니다.");
        setReview({...result.preview,key:reviewKey});
        return;
      }
      setMessage(assigning ? `${selected.length}명의 ${action === "policy.assign" ? "정책 배정을" : "부서 배치를"} 저장했습니다.` : action === "policy.create" ? "정책 새 버전을 저장했습니다." : updatingPolicy ? "정책을 수정했습니다." : deletingPolicy ? "정책을 삭제했습니다." : "저장했습니다. 본인 계정·권한 변경 시 다시 로그인하세요.");
      setReview(undefined);
      if (deletingPolicy || (updatingPolicy && retro)) setCompleted(true);
      else await load();
      await onSaved();
    } catch (e) { setError(errorText(e, "저장에 실패했습니다.")); }
    finally { setBusy(false); }
  }
  const people = data?.people ?? [], departments = data?.departments ?? [];
  const departmentNames = new Map(departments.map(d => [d.id, d.name]));
  const candidates = assigning ? people.filter(p => (p.active || retro) && (action !== "department.assign" || p.departmentId !== request.departmentId)).filter(p =>
    [p.name, p.employeeNo, p.email, departmentNames.get(p.departmentId ?? "") ?? "부서 미배정"].some(value => value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  ).sort((a, b) => a.name.localeCompare(b.name, "ko")) : [];
  const employeeForm = action === "employee.save" || action === "employee.create";
  const isManager = (fields.roles ?? "EMPLOYEE").split(",").includes("MANAGER");
  function changeAction(next: Action) {
    setAction(next);
    setFields(data ? targetFields(data, next, request.id ?? "") : {});
    setError(""); setMessage("");
  }
  return <section className="ws-live-card ws-config" aria-label="관리 데이터 편집">
    {!data && !error && <StatusMessage tone="loading">편집 정보를 불러오는 중입니다.</StatusMessage>}
    {data && request.action === "employee.save" && <div className="ws-config-modes" role="group" aria-label="직원 수정 항목">
      {(["employee.save", "employee.status", "password.reset"] as const).map(mode => <button type="button" key={mode} disabled={busy} aria-label={actions[mode]} aria-pressed={action === mode} onClick={() => changeAction(mode)}>{{ "employee.save": "정보·권한", "employee.status": "계정 상태", "password.reset": "비밀번호" }[mode]}</button>)}
    </div>}
    {error && <StatusMessage tone="error" title="저장하지 못했습니다">{error}</StatusMessage>}{message && <StatusMessage tone="success">{message}</StatusMessage>}
    {data && <form onSubmit={save}>
      <fieldset disabled={busy || completed} className="ws-config-fields" aria-label={actions[action]}>
      {action === "department.save" && <>{input("name", "부서명", "text", true)}{options("parentId", "상위 부서", departments.filter(d => d.id !== fields.id))}{options("managerId", "지정 부서장", people.filter(p => p.active))}</>}
      {employeeForm && <>{input("name", "직원 이름", "text", true)}{action === "employee.create" && <>{input("email", "직원 이메일", "email", true)}{input("password", "임시 비밀번호", "password", true)}</>}{input("employeeNo", "사번")}{options("departmentId", "소속 부서", departments)}{input("hiredAt", "입사일", "date")}{input("terminatedAt", "퇴사일", "date")}<fieldset className="ws-config-choices"><legend>역할</legend><div className="ws-config-choice-list">{["EMPLOYEE", "MANAGER", "ADMIN"].map(role => <label key={role}><input type="checkbox" checked={(fields.roles ?? "EMPLOYEE").split(",").includes(role)} onChange={e => { const roles = new Set((fields.roles ?? "EMPLOYEE").split(",").filter(Boolean)); if (e.target.checked) roles.add(role); else roles.delete(role); setFields(f => ({ ...f, roles: [...roles].join(","), departmentIds: roles.has("MANAGER") ? f.departmentIds ?? "" : "" })); }} />{roleLabel(role)}</label>)}</div></fieldset><fieldset className="ws-config-choices" disabled={!isManager || busy}><legend>부서장 담당 부서</legend><p>{isManager ? "선택한 부서의 지정 부서장으로 반영되며 기존 부서장은 교체됩니다." : "부서장 역할을 선택하면 담당 부서를 고를 수 있습니다."}</p><div className="ws-config-choice-list">{departments.map(d => <label key={d.id}><input type="checkbox" checked={isManager && (fields.departmentIds ?? "").split(",").includes(d.id)} onChange={e => { const ids = new Set((fields.departmentIds ?? "").split(",").filter(Boolean)); if (e.target.checked) ids.add(d.id); else ids.delete(d.id); set("departmentIds", [...ids].join(",")); }} />{d.name}</label>)}</div>{!departments.length && <p>등록된 부서가 없습니다.</p>}</fieldset><p>직원 수정 시 기존 로그인 세션이 종료됩니다. 과거 소속 이력은 이번 관리 범위에 포함되지 않습니다.</p></>}
      {action === "employee.status" && <label>변경할 계정 상태<select aria-label="변경할 계정 상태" required value={fields.active ?? ""} onChange={e => set("active", e.target.value)}><option value="">선택하세요</option><option value="true">활성</option><option value="false">비활성</option></select></label>}
      {action === "password.reset" && <>{input("password", "임시 비밀번호", "password", true)}<p>12~128자. 기존 세션을 종료하고 다음 로그인에서 비밀번호 변경을 요구합니다.</p></>}
      {action === "workplace.save" && <>{input("name", "근무지명", "text", true)}<LocationPicker key={fields.id ?? "new"} latitude={fields.latitude ?? ""} longitude={fields.longitude ?? ""} disabled={busy} onChange={(latitude, longitude) => setFields(f => ({ ...f, latitude, longitude }))} /><label>허용 CIDR (한 줄에 하나)<textarea value={fields.networks ?? ""} onChange={e => set("networks", e.target.value)} /></label><p>GPS 반경 100m 고정. 저장 이후 요청에 적용하며 과거 검증 증거는 보존합니다. CIDR을 비우면 PC 출퇴근이 허용되지 않습니다.</p></>}
      {(action === "policy.create" || updatingPolicy) && <>{updatingPolicy ? <p>{fields.name} v{fields.version} · 적용 시작일 {fields.effectiveFrom}</p> : <>{input("name", "정책명", "text", true)}<label>기존 정책에서 새 버전 생성<select value="" onChange={e => { const policy = policies.filter(p => p.name === e.target.value).sort((a, b) => b.version - a.version)[0]; setFields(f => ({ ...f, name: e.target.value, ...policyFields(policy) })); }}><option value="">기존 정책 선택</option>{[...new Set(policies.map(p => p.name))].map(name => <option key={name}>{name}</option>)}</select></label><p>등록한 설정을 적용 시작일부터 사용합니다. 기본값은 실근로 480분 · 휴게 60분 · 반차 240분 · 배율 1.0/1.5/2.0입니다. </p></>}
      {policyFieldGroups.map(group => <fieldset key={group.title} className="ws-policy-group"><legend>{group.title}</legend><div className="ws-config-fields">
      {group.base.map(key => { const definition = basePolicyFields[key]; if (isHourUnit(key)) return <label key={key}>{hourUnitLabels[key]}<HourInput name={key} minutes={fields[key] ?? definition.default} max={24} required onChange={v => set(key, v)} /></label>; return <label key={key}>{definition.label}<input name={key} type={definition.type} required min={definition.type === "number" ? 0 : undefined} max={definition.type === "number" ? 1440 : undefined} value={fields[key] ?? definition.default} onChange={e => set(key, e.target.value)} /></label>; })}
      {group.choices.map(key => { const definition = choices[key]; return <label key={key}>{definition.label}<select aria-label={definition.label} name={`policy.${key}`} value={policyChoice(key, fields[`policy.${key}`])} onChange={e => set(`policy.${key}`, e.target.value)}>{Object.entries(definition.options).filter(([value]) => value !== "UNDECIDED").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>; })}
      {group.numbers.map(key => { const definition = numberSettings[key]; if (isHourUnit(key)) return <label key={key}>{hourUnitLabels[key]}<HourInput name={`policy.${key}`} minutes={fields[`policy.${key}`] ?? ""} max={definition.max / 60} min={definition.min / 60} onChange={v => set(`policy.${key}`, v)} /></label>; return <label key={key}>{definition.label}<input type="number" min={definition.min} max={definition.max} step="1" name={`policy.${key}`} value={fields[`policy.${key}`] ?? ""} onChange={e => set(`policy.${key}`, e.target.value)} /></label>; })}
      {group.title === "휴일" && <fieldset className="ws-config-choices"><legend>휴무 요일</legend><div className="ws-config-choice-list">{weekdayLabels.map((label, day) => { const days = restWeekdayValues(fields["policy.restWeekdays"]); return <label key={day}><input type="checkbox" checked={days.includes(day)} onChange={e => set("policy.restWeekdays", (e.target.checked ? [...days, day] : days.filter(d => d !== day)).sort((a, b) => a - b).join(","))} />{label}</label>; })}</div><p>공통 캘린더에 등록된 휴일 외에, 선택한 요일을 이 정책의 휴무일로 봅니다. 휴무일은 의무 근로시간 0분이며, 휴무일이라는 이유만으로 휴일 가산이 붙지는 않습니다.</p></fieldset>}
      {group.title === "휴일" && <fieldset className="ws-config-choices"><legend>정기 주휴 요일</legend><div className="ws-config-choice-list">{weekdayLabels.map((label, day) => { const days = weeklyHolidayValues(fields["policy.weeklyHolidayWeekdays"]); return <label key={day}><input type="checkbox" checked={days.includes(day)} onChange={e => set("policy.weeklyHolidayWeekdays", (e.target.checked ? [...days, day] : days.filter(d => d !== day)).sort((a, b) => a - b).join(","))} />{label}</label>; })}</div><p>선택한 요일은 법정 유급휴일로 보며, 이 요일에 근무하면 주 40시간 충족 여부와 관계없이 휴일근로로 가산합니다. 회사 규정(문서 §4.3)의 기본값은 일요일입니다.</p></fieldset>}
      {group.decimals.map(key => <label key={key}>{decimalSettings[key]}<input type="text" inputMode="decimal" name={`policy.${key}`} value={fields[`policy.${key}`] ?? ""} onChange={e => set(`policy.${key}`, e.target.value)} /></label>)}
      </div></fieldset>)}
      {updatingPolicy && retro && <>{input("reason", "수정 사유", "text", true)}<p>새 버전에 수정한 설정을 저장하고 해당 기간의 근태를 재계산합니다. 확정 정산은 보존됩니다.</p></>}
      {action === "policy.create" && <><p>승인・정정 재생・공휴일 수집・알림・세금 연동은 설정 등록과 별도 기능입니다. 승인 필요 시 승인 기능이 연결될 때까지 금액 확정을 보류합니다. 같은 이름의 이전 정책과 직원 배정은 새 적용일에 전환합니다.</p><p>전환 대상: {data.assignments.filter(a => policies.some(p => p.id === a.workPolicyId && p.name === fields.name?.trim() && (!overlappingPolicy || p.id === overlappingPolicy.id)) && (!a.effectiveTo || a.effectiveTo > (fields.effectiveFrom ?? "")) && (!overlappingPolicy?.effectiveTo || a.effectiveFrom < overlappingPolicy.effectiveTo)).map(a => people.find(p => p.id === a.employeeId)?.name ?? a.employeeId).join(", ") || "없음"} · 적용일 {fields.effectiveFrom || "미선택"}</p></>}</>}
      {deletingPolicy && <p><strong>{fields.name} v{fields.version}</strong> 정책을 삭제합니다. 이 정책이 적용 중인 직원은 새 출근 기록을 남기려면 다른 정책을 배정받아야 합니다. 과거 근태와 확정 정산은 보존됩니다.</p>}
      {action === "policy.assign" && <>{options("workPolicyId", "배정 정책", policies.map(p => ({ id: p.id, name: `${p.name} v${p.version} (${p.effectiveFrom}~${p.effectiveTo ?? "종료 없음"})` })), true)}{!retro && <p>새 적용 시작일에 걸친 기존 배정은 해당 날짜에 종료됩니다. 새 배정 종료 후 이전 정책이 자동 복원되지 않습니다. 열린 근무와 과거 계산은 변경하지 않습니다.</p>}</>}
      {(action === "policy.create" || action === "policy.assign") && <>{input("effectiveFrom", "적용 시작일", "date", true)}{overlappingPolicy ? <label>기존 정책 종료일 (제외)<input name="effectiveTo" value={overlappingPolicy.effectiveTo ?? "종료 없음"} readOnly /></label> : input("effectiveTo", "적용 종료일 (제외, 비우면 무기한)", "date")}{(historic) && input("reason","소급 사유","text",true)}{retro && <p>지정 기간에 해당하는 배정만 전환합니다. 종료 근무는 재계산하며 확정 정산은 차액 검토 대상으로 표시합니다.</p>}</>}
      {action === "department.assign" && <p><strong>배치할 부서 · {departmentNames.get(request.departmentId ?? "")}</strong><br />선택한 직원의 소속이 변경되며 해당 직원은 다시 로그인해야 합니다.</p>}
      {assigning && <fieldset className="ws-config-choices ws-employee-picker">
        <legend>{action === "policy.assign" ? "정책을 배정할 직원" : "부서에 배치할 직원"} · {selected.length}명 선택</legend>
        <label>직원 검색<input type="search" placeholder="이름, 사번, 이메일, 현재 부서" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} /></label>
        <div className="ws-config-choice-list">{candidates.map(p => <label key={p.id}>
          <input type="checkbox" checked={selected.includes(p.id)} disabled={!selected.includes(p.id) && selected.length >= 100} onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
          <span><strong>{p.name}{!p.active && " · 비활성"}</strong><small>{departmentNames.get(p.departmentId ?? "") ?? "부서 미배정"} · {p.employeeNo || p.email}</small></span>
        </label>)}</div>
        {!candidates.length && <p>{search ? "검색 결과가 없습니다." : "배치할 수 있는 활성 직원이 없습니다."}</p>}
        {selected.length >= 100 && <p>한 번에 100명까지 선택할 수 있습니다.</p>}
      </fieldset>}
      {reviewed && review && <section className="ws-issues ws-issues-info" aria-label="소급 영향 확인"><header><h3>소급 영향</h3><span className="ws-issues-total">{review.summary.length}건</span></header><ul>{review.summary.map((line,i) => <li key={i}><div className="ws-issue-main"><span>{line}</span></div></li>)}</ul>{review.settlementMonths.length > 0 && <FieldRows rows={[{ label: "영향받는 정산월", wide: true, value: <span className="ws-result-head">{review.settlementMonths.map(m => <a key={m.month} className="ws-chip" href={`/admin/settlements?month=${m.month}`}>{m.month} {m.finalized ? "차액 검토" : "정산 재계산"}</a>)}</span> }]} />}</section>}
      <div className="ws-config-actions"><button type="submit" className={deletingPolicy ? "ws-danger" : undefined} disabled={busy || (assigning && !selected.length) || (action === "workplace.save" && (!fields.latitude || !fields.longitude))}>{busy ? "저장 중…" : retro ? reviewed ? updatingPolicy ? "정책 수정 적용" : overlappingPolicy ? "새 버전 생성 및 소급 적용" : "소급 적용" : "소급 영향 확인" : assigning ? `${selected.length}명 ${action === "policy.assign" ? "정책 배정" : "부서 배치"}` : deletingPolicy ? "정책 삭제" : "변경 저장"}</button></div>
      </fieldset>
    </form>}
  </section>;
}

function targetFields(data: Configuration, action: Action, id: string): Fields {
    let values: Fields = { id };
    if (action === "policy.create" || action === "policy.update" || action === "policy.delete") {
      const policy = data.policies.find(p => p.id === id);
      values = { ...policyFields(policy), name: policy?.name ?? "" };
      if (action !== "policy.create" && policy) values = { ...values, id, version: String(policy.version), effectiveFrom: policy.effectiveFrom };
    } else if (action === "department.save") {
      const d = data.departments.find(d => d.id === id);
      if (d) values = { id, name: d.name, parentId: d.parentId ?? "", managerId: d.managerId ?? "" };
    } else if (action === "workplace.save") {
      const w = data.workplaces.find(w => w.id === id);
      if (w) values = { id, name: w.name, latitude: w.latitude, longitude: w.longitude, networks: data.ranges.filter(r => r.workplaceId === id).map(r => r.ipNetwork).join("\n") };
    } else if (action === "policy.assign") {
      const assignment = data.assignments.find(a => a.id === id);
      if (assignment) values = { employeeId: assignment.employeeId, workPolicyId: assignment.workPolicyId };
    } else {
      const p = data.people.find(p => p.id === id);
      if (p) values = { id, name: p.name, employeeNo: p.employeeNo ?? "", departmentId: p.departmentId ?? "", hiredAt: p.hiredAt ?? "", terminatedAt: p.terminatedAt ?? "", active: String(p.active), roles: data.roles.filter(r => r.employeeId === id).map(r => r.role).join(","), departmentIds: data.managed.filter(m => m.employeeId === id).map(m => m.departmentId).join(",") };
    }
    return values;
}

export function policyFields(policy?: Configuration["policies"][number]): Fields {
  return { ...Object.fromEntries(Object.entries(basePolicyFields).map(([key, definition]) => [key, String(policy?.[key as keyof typeof basePolicyFields] ?? definition.default)])), ...Object.fromEntries(Object.entries({ ...defaultSettings, ...(policy ? {} : workPolicyDefaults), halfDayBreakMinutes: policy?.halfDayBreakMinutes ?? null, holidayMultiplier: policy?.holidayMultiplier ?? null, ...policy?.settings }).map(([key, value]) => [`policy.${key}`, value === null ? "" : String(value)])) };
}

/** 시간 단위로 입력하고 분 문자열로 저장하는 입력. 입력 중인 소수점 같은 중간 상태를 유지하려고 입력 문자열을 따로 둔다. */
function HourInput({ name, minutes, onChange, max, min = 0, required }: { name: string; minutes: string; onChange: (minutes: string) => void; max: number; min?: number; required?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  // 입력 문자열이 현재 분 값과 일치할 때만 입력 문자열을 보여 준다(폼이 다시 채워지면 분 값을 시간으로 변환해 표시).
  const shown = text !== null && hoursToMinutes(text) === minutes ? text : minutesToHours(minutes);
  return <input name={name} type="number" inputMode="decimal" step="any" min={min} max={max} required={required} value={shown} onChange={e => { setText(e.target.value); onChange(hoursToMinutes(e.target.value)); }} />;
}
