"use client";
import { useEffect, useState } from "react";
import type { getPersonalEstimate } from "./personal-service";
import { duration } from "@/modules/dashboard/domain";
import styles from "./estimate-panel.module.css";

const clock = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" });

export function EstimatePanel({ revision }: { revision?: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getPersonalEstimate>>>();
  const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/me/estimate", { cache: "no-store", signal: controller.signal }); const value = await res.json();
        if (!res.ok) throw new Error(value.error);
        if (!controller.signal.aborted) { setData(value); setError(""); }
      } catch (e) { if (!controller.signal.aborted) { setData(undefined); setError(e instanceof Error ? e.message : "예상 퇴근 조회 실패"); } }
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [revision, retry]);
  const expected = data?.at ? new Date(data.at) : null;
  const target = data?.target ?? 0;
  const remaining = data?.remaining ?? null;
  const status = data?.state === "FINISHED" ? "퇴근 완료"
    : data?.isWorkScheduled === false ? "근무 예정 없음"
    : data?.state === "NOT_STARTED" && remaining !== null ? "출근 전" : "미확정";

  return <section className={styles.panel} aria-label="예상 퇴근">
    <h2>예상 퇴근</h2>
    {error ? <p role="alert">{error} <button onClick={() => setRetry(n => n + 1)}>다시 시도</button></p>
      : !data ? <p role="status">조회 중</p>
      : <>
        {expected ? <time className={styles.clock} dateTime={data.at!}>
          {clock.format(expected)}
          {date.format(expected) !== date.format(new Date(data.asOf)) && <small>{date.format(expected)}</small>}
        </time> : <strong className={styles.status}>{status}</strong>}
        {expected && remaining !== null && target > 0 && <div className={styles.progress}>
          <progress aria-label="의무 실근로 진행률" max={target} value={Math.max(0, target - remaining)} />
          <div className={styles.labels}>
            <span>남은 실근로 <strong>{duration(remaining)}</strong></span>
            {!!data.additionalBreak && <span>추가 휴게 <strong>{duration(data.additionalBreak)}</strong></span>}
          </div>
        </div>}
        <details className={styles.details}>
          <summary>{expected ? "산정 기준" : "사유"}</summary>
          <p>{data.reason}</p>
        </details>
      </>}
  </section>;
}
