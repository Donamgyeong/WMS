import Link from "next/link";
import type { ReactNode } from "react";
import { LogoutButton } from "@/modules/identity/forms";
import { requirePage } from "@/modules/identity/service";
import styles from "./dashboard.module.css";
import "@/modules/workspace/design.css";
import "@/modules/workspace/workspace.css";
export async function PersonalShell({ current, children }: { current: string; children: ReactNode }) {
  const actor = await requirePage();
  return <div className={`workspace-design ${styles.dashboard}`}><header className={styles.header}>
    <Link href="/me" className={styles.logo}>WMS</Link>
    <nav aria-label="직원 메뉴" className={styles.navigation}>{[["/me", "대시보드"], ["/me/corrections", "정정 · 알림"], ["/me/attendance", "내 근태"], ["/me/calendar", "근무 캘린더"]].map(([path, label]) => <Link key={path} href={path} aria-label={label} aria-current={current === path ? "page" : undefined}>{label}</Link>)}</nav>
    <details className={styles.account}><summary><span className={styles.employeeLabel}>직원 화면 · </span>{actor.name} 님</summary><div className={styles.accountMenu}>
      <span>{actor.email}</span>{actor.roles.includes("MANAGER") && <Link href="/team">부서 관리</Link>}{actor.roles.includes("ADMIN") && <Link href="/admin">관리자</Link>}
      <Link href="/change-password">비밀번호 변경</Link><LogoutButton />
    </div></details>
  </header><main className={styles.main}>{children}</main></div>;
}
