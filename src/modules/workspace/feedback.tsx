import type { ReactNode } from "react";
import { groupIssues, splitIssues, type Issue } from "./issues";

export type MessageTone = "error" | "warning" | "info" | "success" | "loading";
const toneLabel: Record<MessageTone, string> = { error: "오류", warning: "주의", info: "안내", success: "완료", loading: "진행" };

/** Shared notice block. Errors and warnings are announced as alerts; the rest as polite status. */
export function StatusMessage({ tone, title, note, action, children }: { tone: MessageTone; title?: string; note?: string; action?: ReactNode; children?: ReactNode }) {
  const role = tone === "error" || tone === "warning" ? "alert" : "status";
  return <div className={`ws-message ws-message-${tone}`} role={role} data-tone={tone} data-label={toneLabel[tone]}>
    <div className="ws-message-body">
      {title && <strong>{title}</strong>}
      {children !== undefined && children !== null && children !== "" && <p>{children}</p>}
      {note && <small>{note}</small>}
    </div>
    {action && <div className="ws-message-action">{action}</div>}
  </div>;
}

function IssueItem({ issue }: { issue: Issue & { count: number } }) {
  return <li>
    <div className="ws-issue-main"><span>{issue.title}</span>{issue.count > 1 && <em className="ws-issue-count">{issue.count}건</em>}</div>
    {issue.detail && <small>{issue.detail}</small>}
    {issue.href && <a href={issue.href}>{issue.linkLabel ?? "확인"}</a>}
  </li>;
}

/** A titled group of problems: count first, five items visible, the rest folded, long lists scroll. */
export function IssueGroup({ tone, title, issues, description }: { tone: "error" | "warning" | "info"; title: string; issues: Issue[]; description?: string }) {
  const items = groupIssues(issues);
  if (!items.length) return null;
  const { visible, hidden } = splitIssues(items);
  return <section className={`ws-issues ws-issues-${tone}`} aria-label={title}>
    <header><h3>{title}</h3><span className="ws-issues-total">{issues.length}건</span></header>
    {description && <p>{description}</p>}
    <ul>{visible.map((issue, i) => <IssueItem key={i} issue={issue} />)}</ul>
    {hidden.length > 0 && <details><summary>나머지 {hidden.length}건 보기</summary><ul>{hidden.map((issue, i) => <IssueItem key={i} issue={issue} />)}</ul></details>}
  </section>;
}

/** Label/value rows for history entries so fields stay separated and long free text cannot hide amounts. */
export function FieldRows({ rows }: { rows: { label: string; value: ReactNode; wide?: boolean }[] }) {
  return <dl className="ws-fields">{rows.map(row => <div key={row.label} className={row.wide ? "ws-field-wide" : undefined}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>;
}

export function errorText(error: unknown, fallback: string) {
  const text = error instanceof Error ? error.message.trim() : "";
  return text && !/^(failed to fetch|networkerror|load failed|unexpected token|<!doctype)/i.test(text) ? text : fallback;
}
