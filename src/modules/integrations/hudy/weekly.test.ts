import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
vi.mock("./service", () => ({ importHudy: vi.fn() }));
import { importHudy } from "./service";
import { syncWeekly, weeklySlot } from "./weekly";
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });
function fixture(locked = true, previous: unknown[] = []) {
  vi.stubEnv("HUDY_API_KEY", "test");
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked }] };
    if (sql.startsWith("select kind")) return { rows: previous };
    return { rows: [] };
  });
  const release = vi.fn();
  const pool = { connect: vi.fn().mockResolvedValue({ query, release }) } as unknown as Pool;
  vi.mocked(importHudy).mockResolvedValue({ added: 1, review: [] });
  return { pool, query, release };
}
describe("weekly HuDy synchronization", () => {
  it("월요일 한국 시간 03시 경계와 연말을 계산한다", () => {
    expect(weeklySlot(new Date("2026-11-22T17:59:59Z"))).toEqual({key:"2026-11-16",year:2026});
    expect(weeklySlot(new Date("2026-11-22T18:00:00Z"))).toEqual({key:"2026-11-23",year:2026});
    expect(weeklySlot(new Date("2026-12-31T15:00:00Z"))).toEqual({key:"2026-12-28",year:2027});
  });
  it("놓친 주간 실행을 보충하고 올해·다음 해를 동기화한다", async () => {
    const f=fixture(); await syncWeekly(f.pool,"calendar",new Date("2026-11-18T00:00:00Z"));
    expect(importHudy).toHaveBeenCalledTimes(2);
    expect(vi.mocked(importHudy).mock.calls.map(c=>c[2])).toEqual([2026,2027]);
    expect(vi.mocked(importHudy).mock.calls[0].slice(3)).toEqual(["HUDY_SCHEDULER","주간 공휴일 자동 수집","2026-11-16:calendar:2026"]);
    expect(f.release).toHaveBeenCalled();
  });
  it("중복 worker는 API 호출을 하지 않는다", async () => {
    const f=fixture(false); await syncWeekly(f.pool,"calendar"); expect(importHudy).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalled();
  });
  it("같은 주 성공 이력이 있으면 재호출하지 않는다", async () => {
    const f=fixture(true,[{kind:"hudy.weekly.success"}]); await syncWeekly(f.pool,"calendar"); expect(importHudy).not.toHaveBeenCalled();
  });
  it("실패 후 24시간 동안 재호출하지 않는다", async () => {
    const f=fixture(true,[{kind:"hudy.weekly.failure",created_at:"2026-11-18T00:00:00Z"}]); await syncWeekly(f.pool,"calendar",new Date("2026-11-18T23:59:00Z")); expect(importHudy).not.toHaveBeenCalled();
  });
  it("24시간 지난 실패는 재시도한다", async () => {
    const f=fixture(true,[{kind:"hudy.weekly.failure",created_at:"2026-11-18T00:00:00Z"}]); await syncWeekly(f.pool,"calendar",new Date("2026-11-19T00:00:00Z")); expect(importHudy).toHaveBeenCalledTimes(2);
  });
  it("실패 이력을 저장하고 다음 연도도 시도하며 잠금을 해제한다", async () => {
    const f=fixture(); vi.mocked(importHudy).mockRejectedValueOnce(new Error("private-key"));
    await syncWeekly(f.pool,"calendar");
    expect(importHudy).toHaveBeenCalledTimes(2);
    expect(f.query.mock.calls.some(c=>c[0].includes("hudy.weekly.failure"))).toBe(true);
    expect(JSON.stringify(f.query.mock.calls)).not.toContain("private-key");
    expect(f.query.mock.calls.at(-1)?.[0]).toContain("pg_advisory_unlock");
  });
  it("설정 누락은 DB 접속 전에 거부한다", async () => {
    const f=fixture(); vi.stubEnv("HUDY_API_KEY",""); await expect(syncWeekly(f.pool,"calendar")).rejects.toThrow("required"); expect(f.pool.connect).not.toHaveBeenCalled();
  });
});
