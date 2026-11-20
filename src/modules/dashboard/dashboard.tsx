"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { EstimatePanel } from "@/modules/calendar/estimate-panel";
import { AttendancePanel } from "@/modules/attendance/client";
import { duration, type DashboardData } from "./domain";
import styles from "./dashboard.module.css";

type Props = { name: string; account: ReactNode; denied?: boolean };
const days = ["월", "화", "수", "목", "금", "토", "일"];

export function EmployeeDashboard({ name, account, denied }: Props) {
  const [data, setData] = useState<DashboardData>();
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setData(value); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "대시보드를 불러오지 못했습니다."); }
  }, []);
  useEffect(() => {
    const initial = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => void refresh(), 30000);
    return () => { clearTimeout(initial); clearInterval(interval); };
  }, [refresh]);
  return (
    <div className={styles.dashboard}>
      <header className={styles.header}>
        <Link href="/me" className={styles.logo}>WMS</Link>
        <nav aria-label="직원 메뉴" className={styles.navigation}>
          <Link href="/me" aria-current="page">대시보드</Link>
          <Link href="/me/corrections" aria-label="정정 · 알림">정정 · 알림</Link>
          <Link href="/me/attendance" aria-label="내 근태">내 근태</Link>
          <Link href="/me/calendar" aria-label="근무 캘린더">근무 캘린더</Link>
        </nav>
        <details className={styles.account}>
          <summary><span className={styles.employeeLabel}>직원 화면 · </span>{name} 님</summary>
          <div className={styles.accountMenu}>{account}</div>
        </details>
      </header>
      <main className={styles.main}>
        <h1>내 근무 현황</h1>
        {denied && <p role="alert">접근 권한이 없습니다.</p>}
        <div className={styles.grid}>
          <div className={`${styles.card} ${styles.work}`}><AttendancePanel onRecorded={refresh} /><EstimatePanel revision={data?.asOf} /></div>
          <section className={`${styles.card} ${styles.week}`} aria-labelledby="week-heading">
            <h2 id="week-heading">이번 주 근로시간</h2>
            {error && <p role="alert">{error} {data && "이전 조회 결과입니다."}<button onClick={() => void refresh()}>다시 시도</button></p>}
            {!data ? !error && <p>통계를 불러오는 중입니다.</p> : <>
              <div className={styles.panelHeading}>
                <p className={styles.weekDuration}>{duration(data.totalMinutes)}</p>
                {data.provisional && <span className={styles.badge}>잠정</span>}
              </div>
              <ul className={styles.chart} aria-label="요일별 실제 근로시간">
                {data.daily.map((day, i) => <li key={day.date} className={day.date === data.today ? styles.currentDay : undefined}>
                  <Link href={`/me/attendance?date=${day.date}`} aria-label={`${day.date} 실근로 ${duration(day.minutes)} · 출근일 기준 근태 상세`}>
                    <span>{day.minutes >= 60 ? `${Number((day.minutes / 60).toFixed(1))}h` : day.minutes ? `${Math.floor(day.minutes)}m` : "0"}</span>
                    <span aria-hidden="true" className={styles.bar} style={{ height: day.minutes / Math.max(480, ...data.daily.map(d => d.minutes)) * 80 }} />
                    <span>{days[i]}{day.date === data.today && <span className={styles.todayDot} aria-label="오늘" />}</span>
                  </Link>
                </li>)}
              </ul>
              <div className={styles.weekLimit}>
                <meter aria-label="52시간 대비 누적 실근로" min={0} max={3120} value={Math.min(3120, data.totalMinutes)} />
                <span>{data.totalMinutes > 3120 ? `52시간 + ${duration(data.totalMinutes - 3120)}` : "52시간"}</span>
              </div>
              <details className={styles.footnote}><summary>집계 기준</summary>
                <p>{data.from}~{data.daily.at(-1)?.date} · 서울 시간</p>
                <p>휴게 제외. 자정을 넘긴 근무는 실제 일한 날짜에 나눠 표시합니다. 주 시작일·자동 경보 정책은 미정입니다.</p>
              </details>
            </>}
          </section>
          <section className={data?.missing.length ? styles.attention : styles.normalAttention} aria-label="확인할 사항">
            <h2>미종료 근무 확인</h2>
            {!data ? <p>{error ? "미종료 기록 조회 실패" : "기록을 불러오는 중입니다."}</p> : data.missing.length ? data.missing.map(record => <p key={record.id}><Link href={`/me/attendance?date=${record.date}`}>{record.date} 출근 후 미종료 · 기록 확인·정정 →</Link></p>) : <p>이전 근무일의 미종료 기록이 없습니다.</p>}
          </section>
          <section id="upcoming" className={`${styles.card} ${styles.upcoming}`} aria-labelledby="upcoming-heading">
            <div className={styles.panelHeading}><h2 id="upcoming-heading">다가오는 일정</h2><Link href="/me/calendar">캘린더 →</Link></div>
            {!data ? <p>{error ? "조회 실패" : "조회 중"}</p> : data.upcoming.length ?
              <ul className={styles.timeline}>{data.upcoming.map(item => <li key={item.id}>
                <Link href={`/me/calendar?date=${item.date}`}><time dateTime={item.date}>{item.date.slice(5).replace("-", ".")}</time><strong>{item.label}</strong></Link>
              </li>)}</ul> : <p className={styles.small}>등록된 일정이 없습니다.</p>}
          </section>
        </div>
      </main>
    </div>
  );
}
