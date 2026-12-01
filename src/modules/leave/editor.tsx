"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveLabel } from "@/modules/policy/leave";
import { StatusMessage } from "@/modules/workspace/feedback";
import { HOURLY_HOURS, isPartialType, leaveTypeText, MANUAL_LEAVE_TYPES } from "./domain";
import type { getLeaves, previewLeave } from "./service";
type Overview = Awaited<ReturnType<typeof getLeaves>>;
type Preview = Awaited<ReturnType<typeof previewLeave>>;
type Registration = Overview["registrations"][number];
const statusText: Record<string, string> = { APPROVED: "등록됨", CANCELLED: "취소됨", PENDING: "대기", REJECTED: "반려" };
const sourceText: Record<string, string> = { MANUAL: "수동 등록(임시)", DAOFFICE: "다우오피스 연동", LEGACY: "기존 데이터" };
const time = (iso: string) => new Date(iso).toLocaleTimeString("sv-SE", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" });
type Form = { leaveType: string; leavePart: string; hours: string; from: string; to: string; note: string };
/** 휴가 수동 등록(다우오피스 API 연동 전 임시). 연차·무급휴가는 기간, 반차·반반차·시간 휴가는 하루와 오전/오후로 등록한다. */
export function LeaveEditor({ employees, initialEmployeeId = "", initialDate = "", onSaved }: { employees: { id: string; name: string; department: string }[]; initialEmployeeId?: string; initialDate?: string; onSaved: () => Promise<void> }) {
  const empty: Form = { leaveType: "ANNUAL", leavePart: "AM", hours: "2", from: initialDate, to: initialDate, note: "" };
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [data, setData] = useState<Overview>();
  const [form, setForm] = useState<Form>(empty);
  const [editing, setEditing] = useState<Registration>();
  const [cancelling, setCancelling] = useState<Registration>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const partial = isPartialType(form.leaveType);
  const load = useCallback(async (id: string, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/leave?employeeId=${encodeURIComponent(id)}`, { cache: "no-store", signal }); const value = await res.json();
      if (!res.ok) throw new Error(value.error);
      if (!signal?.aborted) setData(value);
    } finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => {
    if (!employeeId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => void load(employeeId, controller.signal).catch(e => { if (!controller.signal.aborted) setError(e.message); }), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [employeeId, load]);
  const change = (patch: Partial<Form>) => { setForm(f => ({ ...f, ...patch })); setPreview(undefined); };
  const request = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/admin/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const value = await res.json(); if (!res.ok) throw new Error(value.error); return value;
  };
  const payload = () => ({ employeeId, leaveType: form.leaveType, leavePart: partial ? form.leavePart : undefined, hours: form.leaveType === "HOURLY" ? form.hours : undefined, from: form.from, to: partial ? form.from : form.to, note: form.note });
  async function run(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : "처리하지 못했습니다."); } finally { inFlight.current = false; setBusy(false); }
  }
  const reset = () => { setForm(empty); setEditing(undefined); setCancelling(undefined); setPreview(undefined); };
  const doPreview = (e: React.FormEvent) => { e.preventDefault(); void run(async () => setPreview(await request({ action: "preview", key: editing?.key, ...payload() }))); };
  const save = () => run(async () => {
    const result = cancelling
      ? await request({ action: "cancel", key: cancelling.key, employeeId, note: form.note, revision: data!.revision })
      : await request({ action: editing ? "update" : "create", key: editing?.key, revision: data!.revision, ...payload() });
    setNotice(`${result.message}${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`);
    reset(); await load(employeeId); await onSaved();
  });
  function edit(r: Registration) { setEditing(r); setCancelling(undefined); setPreview(undefined); setForm({ leaveType: r.leaveType, leavePart: r.leavePart ?? "AM", hours: String(r.hours ?? 2), from: r.from, to: r.to, note: r.note ?? "" }); }
  function startCancel(r: Registration) { setCancelling(r); setEditing(undefined); setPreview(undefined); setForm(f => ({ ...f, note: "" })); }
  const name = employees.find(e => e.id === employeeId)?.name;
  return <section className="ws-live-card" aria-label="휴가 등록·수정">
    <p>다우오피스 API 연동 전 임시 기능입니다. 연차·무급휴가는 기간으로 등록하며 근무일만 휴가로 저장합니다(휴일·주말 제외). 반차·반반차·시간 휴가(2·4·6시간)는 하루 1건을 출근 직후(오전) 또는 퇴근 직전(오후)에 붙여서만 쓰며, 시각은 근무정책의 출근 시작 시각(유연근무 기준)으로 자동 계산합니다. 저장해도 근태·임금은 자동 재계산하지 않으며 확정 정산은 보존합니다.</p>
    {error && <StatusMessage tone="error" title="처리하지 못했습니다">{error}</StatusMessage>}{notice && <StatusMessage tone="success">{notice}</StatusMessage>}
    <div className="ws-live-filters">
      <label>대상 직원<select value={employeeId} disabled={busy} onChange={e => { setEmployeeId(e.target.value); setData(undefined); reset(); setError(""); setNotice(""); }}><option value="">직원 선택</option>{employees.map(p => <option key={p.id} value={p.id}>{p.name} · {p.department}</option>)}</select></label>
      <button type="button" className="ws-secondary" disabled={!employeeId || loading || busy} onClick={() => void load(employeeId).catch(e => setError(e.message))}>목록 새로고침</button>
    </div>
    {employeeId && !data && !error && <StatusMessage tone="loading">휴가 목록을 조회 중입니다.</StatusMessage>}
    {data && <>
      <h3>{name} 휴가 등록 내역</h3>
      {data.registrations.length === 0 ? <p>등록된 휴가가 없습니다.</p> : <ul aria-label="휴가 등록 내역">{data.registrations.map(r => <li key={r.key}>
        <strong>{leaveLabel(r.leaveType, r.leavePart)}</strong> · {r.from}{r.to !== r.from && ` ~ ${r.to}`} ({r.days}일{isPartialType(r.leaveType) ? ` · ${r.hours ? `${r.hours}시간 · ` : ""}${time(r.startAt)}~${time(r.endAt)}` : ""}) · {statusText[r.status] ?? r.status} · {sourceText[r.source] ?? r.source}{r.note && ` · ${r.note}`}
        {r.editable && <span className="ws-inline-actions"><button type="button" className="ws-secondary" disabled={busy} onClick={() => edit(r)}>수정</button><button type="button" className="ws-danger" disabled={busy} onClick={() => startCancel(r)}>취소</button></span>}
        {!r.editable && r.status === "APPROVED" && <small> · 수동 등록 건만 수정·취소할 수 있습니다.</small>}
      </li>)}</ul>}
      <form onSubmit={doPreview}>
        <h3>{cancelling ? `${leaveLabel(cancelling.leaveType, cancelling.leavePart)} ${cancelling.from} 등록 취소` : editing ? "휴가 수정 (기존 등록을 취소하고 새로 저장)" : "휴가 새로 등록"}</h3>
        <p aria-label="대상">대상: {name} · {cancelling ? `${cancelling.from}${cancelling.to !== cancelling.from ? ` ~ ${cancelling.to}` : ""}` : `${form.from || "날짜 미입력"}${!partial && form.to !== form.from ? ` ~ ${form.to}` : ""}`}</p>
        <fieldset disabled={busy} className="ws-live-filters" style={{ border: 0, padding: 0, minWidth: 0 }}>
          {!cancelling && <>
            <label>휴가 유형<select value={form.leaveType} onChange={e => change({ leaveType: e.target.value })}>{MANUAL_LEAVE_TYPES.map(t => <option key={t} value={t}>{leaveTypeText[t]}</option>)}</select></label>
            {form.leaveType === "HOURLY" && <label>휴가 시간<select value={form.hours} onChange={e => change({ hours: e.target.value })}>{HOURLY_HOURS.map(h => <option key={h} value={h}>{h}시간</option>)}</select></label>}
            {partial && <label>시간대<select value={form.leavePart} onChange={e => change({ leavePart: e.target.value })}><option value="AM">오전</option><option value="PM">오후</option></select></label>}
            <label>{partial ? "날짜" : "시작일"}<input type="date" required value={form.from} onChange={e => change({ from: e.target.value, ...(partial ? { to: e.target.value } : {}) })} /></label>
            {!partial && <label>종료일 (포함)<input type="date" required value={form.to} min={form.from} onChange={e => change({ to: e.target.value })} /></label>}
          </>}
          <label>{cancelling ? "취소 사유" : "사유"}<input required maxLength={254} value={form.note} onChange={e => change({ note: e.target.value })} /></label>
          {cancelling ? <button type="button" className="ws-primary" disabled={!form.note.trim()} onClick={() => void save()}>{busy ? "처리 중…" : "등록 취소"}</button> : <button type="submit" className="ws-secondary">계산 미리보기</button>}
          {(editing || cancelling) && <button type="button" className="ws-secondary" onClick={reset}>편집 취소</button>}
        </fieldset>
      </form>
      {preview && <section aria-label="저장 미리보기"><h3>저장 미리보기</h3>
        <p>{name} · {leaveTypeText[preview.input.leaveType]}{preview.input.hours ? ` ${preview.input.hours}시간` : ""}{preview.input.leavePart && `(${preview.input.leavePart === "AM" ? "오전" : "오후"})`} · 근무일 {preview.records.length}일</p>
        <ul>{preview.records.map(r => <li key={r.day}>{r.day} · {preview.input.leavePart ? `${time(r.startAt)}~${time(r.endAt)} (정책 기준 자동 계산)` : "하루 전체"}</li>)}</ul>
        {preview.warnings.map(w => <p key={w} className="ws-live-note">{w}</p>)}
        <div className="ws-inline-actions"><button type="button" className="ws-primary" disabled={busy} onClick={() => void save()}>{busy ? "저장 중…" : editing ? "수정 저장" : "등록 저장"}</button><button type="button" className="ws-secondary" onClick={() => setPreview(undefined)}>미리보기 닫기</button></div>
      </section>}
    </>}
  </section>;
}
