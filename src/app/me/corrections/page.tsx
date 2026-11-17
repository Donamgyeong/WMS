import Link from "next/link";
import { requirePage } from "@/modules/identity/service";
import { LogoutButton } from "@/modules/identity/forms";
import { CorrectionClient } from "@/modules/attendance/correction-client";
import styles from "@/modules/dashboard/dashboard.module.css";
import "@/modules/workspace/design.css";
import "@/modules/workspace/workspace.css";
export default async function CorrectionsPage() {
  const actor = await requirePage();
  return <div className={`workspace-design ${styles.dashboard}`}><header className={styles.header}>
    <Link href="/me" className={styles.logo}>WMS</Link>
    <nav aria-label="직원 메뉴" className={styles.navigation}>
      <Link href="/me">대시보드</Link><Link href="/me/corrections" aria-label="정정 · 알림" aria-current="page">정정 · 알림</Link>
      <Link href="/me#today-records" aria-label="내 근태">내 근태</Link><Link href="/me#upcoming" aria-label="근무 캘린더">근무 캘린더</Link>
    </nav>
    <details className={styles.account}><summary><span className={styles.employeeLabel}>직원 화면 · </span>{actor.name} 님</summary><div className={styles.accountMenu}>
      <span>{actor.email}</span>
      {actor.roles.includes("MANAGER") && <Link href="/team">부서 관리</Link>}
      {actor.roles.includes("ADMIN") && <Link href="/admin">관리자</Link>}
      <Link href="/change-password">비밀번호 변경</Link><LogoutButton />
    </div></details>
  </header><main className={styles.main}><CorrectionClient /></main></div>;
}
