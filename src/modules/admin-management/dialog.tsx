"use client";
import { useEffect, useRef } from "react";
import { ConfigurationEditor, type ConfigurationRequest } from "./editor";
export function ConfigurationDialog({ request, onClose, onSaved }: { request: ConfigurationRequest | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = request ? request.action === "department.assign" ? "부서에 직원 배치" : request.action === "policy.create" ? "근무 정책 새 버전 생성" : request.action === "policy.retroactive" ? "정책 수정 후 소급 적용" : request.action === "policy.update" ? "예약 정책 수정" : request.action === "policy.assign" ? "정책 배정 · 새 적용일부터 전환" : ({ "department.save": "부서", "employee.create": "직원", "employee.save": "직원", "employee.status": "계정 상태", "password.reset": "비밀번호", "workplace.save": "근무지" }[request.action] + (request.id ? " 수정" : " 등록")) : "";
  useEffect(() => { if (request && !dialog.current?.open) dialog.current?.showModal(); }, [request]);
  return <dialog ref={dialog} className="ws-config-dialog" aria-label={title} onClose={onClose}>
    {request && <>
      <div className="ws-config-dialog-header"><h2>{title}</h2><button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      <ConfigurationEditor key={JSON.stringify(request)} request={request} onSaved={onSaved} />
    </>}
  </dialog>;
}
