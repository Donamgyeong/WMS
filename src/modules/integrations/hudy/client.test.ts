import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHolidays, parseHolidays } from "./client";
const row = { id: "1", name: "신정", date: "2026-01-01", type: "public" };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("HuDy", () => {
  it("날짜 원문을 보존한다", () => { expect(parseHolidays({ result: true, data: [row] }, 2026)).toEqual([row]); });
  it.each([null, {result:false,data:[row]}, {result:true,data:[]}, {result:true,data:[row,row]}, {result:true,data:[{...row,date:"2026-02-30"}]}, {result:true,data:[{...row,type:"custom"}]}])("불완전·중복·미지원 응답을 거부한다", v => { expect(() => parseHolidays(v,2026)).toThrow(); });
  it("연도 밖 응답을 거부한다", () => { expect(() => parseHolidays({result:true,data:[row]},2027)).toThrow(); });
  it("키 누락 시 네트워크 호출 없이 실패한다", async () => { vi.stubEnv("HUDY_API_KEY", ""); const mock=vi.fn(); vi.stubGlobal("fetch",mock); await expect(fetchHolidays(2026)).rejects.toThrow("HUDY_API_KEY"); expect(mock).not.toHaveBeenCalled(); });
  it("환경변수 키를 서버 인증 헤더에 전달한다", async () => { vi.stubEnv("HUDY_API_KEY","test-key"); const mock=vi.fn().mockResolvedValue(Response.json({result:true,data:[row]})); vi.stubGlobal("fetch",mock); await fetchHolidays(2026); expect(mock.mock.calls[0][1]).toMatchObject({headers:{"x-api-key":"test-key"},cache:"no-store",redirect:"error"}); });
  it("외부 오류 내용을 노출하지 않는다", async () => { vi.stubEnv("HUDY_API_KEY","secret"); vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("secret"))); await expect(fetchHolidays(2026)).rejects.toThrow("기존 휴일은 유지"); });
});
