import { spawnSync } from "node:child_process";
import { beforeEach, afterAll, describe, expect, it } from "vitest";
import { verifyPassword } from "better-auth/crypto";
import { testPool, seed, initialPassword } from "../fixtures";
import { seedAttendance } from "../attendance-fixtures";
import type { Principal } from "../../src/modules/identity/domain";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getDb } = await import("../../src/db");
const { changeConfiguration, getConfiguration } = await import("../../src/modules/admin-management/service");
const db = getDb();
const admin: Principal = { userId: "admin", employeeId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false };
const employee: Principal = { ...admin, employeeId: "employee", userId: "employee", roles: ["EMPLOYEE"] };
const change = async (body: Record<string, unknown>) => changeConfiguration(db, admin, { revision: (await getConfiguration(db, admin)).revision, ...body });
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
beforeEach(async () => { await seed(pool); await seedAttendance(pool); });
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
describe("조직·계정·정책·근무지 변경", () => {
  it("이미 적용 중인 정책의 휴무 요일을 일요일만으로 수정하면 새 버전과 관리자 캘린더에 반영된다", async () => {
    const { getManagement } = await import("../../src/modules/workspace/management-service");
    const query = { from: "2026-11-01", to: "2026-12-01" };
    expect((await getManagement(admin, "admin", "admin-calendar", query)).restWeekdays).toEqual({ rest: [0, 6], mixed: [] });
    const body = { action: "policy.update", id: "standard", reason: "휴무 요일 변경", settings: { restWeekdays: [0] } };
    const review = await change({ ...body, preview: true });
    if (!("preview" in review)) throw new Error("정책 수정 영향 검토 결과가 없습니다.");
    await change({ ...body, review: review.preview.revision });
    expect((await pool.query("select settings->'restWeekdays' as rest, archived_at is null as active from work_policies order by version")).rows).toEqual([{ rest: null, active: false }, { rest: [0], active: true }]);
    expect((await getManagement(admin, "admin", "admin-calendar", query)).restWeekdays).toEqual({ rest: [0], mixed: [] });
  });
  it("수정한 정책을 검토한 기간의 원래 배정에만 적용하고 확정 정산을 보존한다", async () => {
    await pool.query("update work_policies set effective_to='2021-11-07' where id='standard'");
    await pool.query("insert into work_policies(id,name,version,effective_from) values('next','기본',2,'2021-11-07')");
    await pool.query("update employee_policy_assignments set effective_to='2021-11-07' where work_policy_id='standard'");
    await pool.query("insert into employee_policy_assignments(id,employee_id,work_policy_id,effective_from) values('next-assignment','manager','next','2021-11-07')");
    await pool.query("insert into work_policies(id,name,version,effective_from) values('other','다른 정책',1,'2020-01-01')");
    await pool.query("update employee_policy_assignments set effective_to='2021-11-05' where employee_id='employee'");
    await pool.query("insert into employee_policy_assignments(id,employee_id,work_policy_id,effective_from) values('other-assignment','employee','other','2021-11-05')");
    await pool.query("truncate payroll.payroll_periods cascade");
    await pool.query("insert into payroll.payroll_periods(id,period_start,period_end,status,finalized_at) values('retro-config-final','2021-11-01','2021-12-01','FINALIZED',now())");
    try {
      const finalized = (await pool.query("select * from payroll.payroll_periods where period_start='2021-11-01'")).rows;
      const before = await getConfiguration(db, admin);
      const body = { action: "policy.create", name: "기본", effectiveFrom: "2021-11-04", effectiveTo: "2021-11-07", reason: "근무 시간 정정", dailyWorkMinutes: 420 };
      const result = await change({ ...body, preview: true });
      expect(result).toHaveProperty("preview");
      if (!("preview" in result)) throw new Error("소급 영향 검토 결과가 없습니다.");
      const { preview } = result;
      expect(preview.settlementMonths).toContainEqual({ month: "2021-11", finalized: true });
      expect((await getConfiguration(db, admin)).revision).toBe(before.revision);
      await expect(change({ ...body, dailyWorkMinutes: 430, review: preview.revision })).rejects.toMatchObject({ status: 409 });
      await change({ ...body, review: preview.revision });
      const after = await getConfiguration(db, admin);
      const policy = after.policies.find(p => p.name === "기본" && p.version === 3)!;
      expect(policy).toMatchObject({ name: "기본", version: 3, effectiveFrom: "2021-11-04", effectiveTo: "2021-11-07", dailyWorkMinutes: 420 });
      expect(after.policies.find(p => p.id === "standard")).toEqual({ ...before.policies.find(p => p.id === "standard"), effectiveTo: body.effectiveFrom });
      expect(after.policies.find(p => p.id === "next")).toEqual(before.policies.find(p => p.id === "next"));
      expect(after.assignments.filter(a => a.employeeId === "employee").sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).map(a => [a.workPolicyId, a.effectiveFrom, a.effectiveTo])).toEqual([
        ["standard", "2020-01-01", "2021-11-04"], [policy.id, "2021-11-04", "2021-11-05"], ["other", "2021-11-05", null],
      ]);
      expect(after.assignments).toContainEqual(expect.objectContaining({ employeeId: "manager", workPolicyId: "next", effectiveFrom: "2021-11-07" }));
      expect((await pool.query("select * from payroll.payroll_periods where period_start='2021-11-01'")).rows).toEqual(finalized);
      expect((await pool.query("select metadata from payroll.audit_logs where action='policy.create.retroactive' and target_id=$1", [policy.id])).rows[0].metadata).toMatchObject({ sourcePolicyId: "standard", reason: body.reason });
    } finally {
      await pool.query("truncate payroll.payroll_periods cascade");
    }
  });
  it.each([future(10), null])("소급 수정 정책과 배정에 기존 정책 종료일 %s을 적용한다", async effectiveTo => {
    await pool.query("update work_policies set effective_to=$1 where id='standard'", [effectiveTo]);
    await pool.query("update employee_policy_assignments set effective_to=$1 where work_policy_id='standard'", [effectiveTo]);
    const body = {
      action: "policy.create", name: "기본", effectiveFrom: "2021-11-04",
      reason: "근무 시간 정정",
    };
    const result = await change({ ...body, preview: true });
    if (!("preview" in result)) throw new Error("소급 영향 검토 결과가 없습니다.");
    await expect(change(body)).rejects.toMatchObject({ status: 409 });
    await change({ ...body, review: result.preview.revision });
    const after = await getConfiguration(db, admin);
    const policy = after.policies.find(p => p.id !== "standard")!;
    expect(policy).toMatchObject({ effectiveFrom: body.effectiveFrom, effectiveTo });
    const assignments = after.assignments.filter(a => a.employeeId === "employee")
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    expect(assignments.map(a => [a.workPolicyId, a.effectiveFrom, a.effectiveTo])).toEqual([
      ["standard", "2020-01-01", body.effectiveFrom],
      [policy.id, body.effectiveFrom, effectiveTo],
    ]);
  });
  it("배정이 없는 정책도 새 버전으로 소급 전환하며 별도 소급 생성 요청을 거부한다", async () => {
    await pool.query("delete from employee_policy_assignments where work_policy_id='standard'");
    const body = { action: "policy.create", name: "기본", effectiveFrom: "2021-11-04", reason: "정책 이력 정정" };
    await expect(change({ ...body, action: "policy.retroactive", id: "standard" })).rejects.toThrow("지원하지 않는 작업");
    const result = await change({ ...body, preview: true });
    if (!("preview" in result)) throw new Error("소급 영향 검토 결과가 없습니다.");
    expect(result.preview.summary).toEqual([]);
    const { id } = await change({ ...body, review: result.preview.revision });
    expect((await getConfiguration(db, admin)).policies.find(p => p.id === id)).toMatchObject({
      name: "기본", version: 2, effectiveFrom: body.effectiveFrom, effectiveTo: null,
    });
  });
  it("예약 정책 설정을 같은 버전에 저장하고 기존 배정과 적용된 정책을 보존한다", async () => {
    const start = future(10);
    const { id } = await change({ action: "policy.create", name: "기본", effectiveFrom: start, breakMinutes: 45 });
    const before = await getConfiguration(db, admin);
    await change({ action: "policy.update", id, dailyWorkMinutes: 450, settings: { halfDayBreakMinutes: 30 } });
    const after = await getConfiguration(db, admin);
    expect(after.policies).toHaveLength(before.policies.length);
    expect(after.policies.find(p => p.id === id)).toMatchObject({
      version: 2, effectiveFrom: start, dailyWorkMinutes: 450, breakMinutes: 45,
      halfDayBreakMinutes: 30, settings: { halfDayBreakMinutes: 30, allocation: "UNDECIDED" },
    });
    expect(after.policies.find(p => p.id === "standard")).toEqual(before.policies.find(p => p.id === "standard"));
    expect(after.assignments).toEqual(before.assignments);
    await expect(change({ action: "policy.update", id: "standard", reason: "기존 정책 수정" })).rejects.toMatchObject({ status: 409 });
    await expect(change({ action: "policy.update", id, dailyWorkMinutes: -1 })).rejects.toThrow();
    await expect(change({ action: "policy.update", id, revision: before.revision })).rejects.toThrow("다른 변경");
    expect((await getConfiguration(db, admin)).revision).toBe(after.revision);
  });
  it("정책 삭제 시 과거 배정을 보존하고 예약 배정을 취소한다", async () => {
    const start = future(10);
    await pool.query("insert into work_policies(id,name,version,effective_from) values('scheduled','별도 예약 정책',1,$1)", [start]);
    await pool.query("update employee_policy_assignments set effective_to=$1 where employee_id='employee'", [start]);
    await pool.query("insert into employee_policy_assignments(id,employee_id,work_policy_id,effective_from) values('scheduled-assignment','employee','scheduled',$1)", [start]);
    await expect(changeConfiguration(db, employee, { action: "policy.delete", id: "scheduled" })).rejects.toMatchObject({ status: 403 });
    await change({ action: "policy.delete", id: "scheduled" });
    await change({ action: "policy.delete", id: "standard" });
    const after = await getConfiguration(db, admin);
    expect(after.policies).toHaveLength(2);
    expect(after.policies.every(p => p.archivedAt)).toBe(true);
    expect(after.assignments).not.toContainEqual(expect.objectContaining({ id: "scheduled-assignment" }));
    expect(after.assignments).toContainEqual(expect.objectContaining({ employeeId: "employee", workPolicyId: "standard", effectiveFrom: "2020-01-01", effectiveTo: expect.any(String) }));
    await expect(change({ action: "policy.assign", employeeId: "employee", workPolicyId: "scheduled", effectiveFrom: start })).rejects.toMatchObject({ status: 400 });
    const { id } = await change({ action: "policy.create", name: "별도 예약 정책", effectiveFrom: start });
    expect((await getConfiguration(db, admin)).policies.find(p => p.id === id)?.version).toBe(2);
  });
  it("직원에서 지정한 담당 부서를 부서 정보에 반영하고 제거한다", async () => {
    await change({ action: "employee.save", id: "employee", name: "employee", roles: ["EMPLOYEE", "MANAGER"], departmentIds: ["d1", "d2"] });
    let data = await getConfiguration(db, admin);
    expect(data.departments.map(d => d.managerId)).toEqual(["employee", "employee"]);
    expect(data.managed.filter(m => m.employeeId === "manager")).toHaveLength(0);
    expect(data.roles.filter(r => r.employeeId === "manager").map(r => r.role)).toEqual(["EMPLOYEE"]);
    await change({ action: "employee.save", id: "employee", name: "employee", roles: ["EMPLOYEE", "MANAGER"], departmentIds: ["d2"] });
    data = await getConfiguration(db, admin);
    expect(data.departments.map(d => d.managerId)).toEqual([null, "employee"]);
    expect(data.managed.filter(m => m.employeeId === "employee").map(m => m.departmentId)).toEqual(["d2"]);
  });
  it("부서에서 일반 직원을 부서장으로 지정·교체·해제하며 다른 담당 부서는 보존한다", async () => {
    await pool.query("insert into auth_sessions(id,token,user_id,expires_at) values('manager-session','manager-token','manager',now()+interval '1 hour')");
    await change({ action: "department.save", id: "d1", name: "개발", managerId: "employee" });
    await change({ action: "department.save", id: "d2", name: "운영", managerId: "employee" });
    let data = await getConfiguration(db, admin);
    expect(data.roles).toContainEqual({ employeeId: "employee", role: "MANAGER" });
    expect(data.managed.filter(m => m.employeeId === "employee")).toHaveLength(2);
    expect((await pool.query("select id from auth_sessions where user_id='manager'")).rowCount).toBe(0);
    await change({ action: "department.save", id: "d1", name: "개발", managerId: "admin" });
    data = await getConfiguration(db, admin);
    expect(data.managed.filter(m => m.employeeId === "employee").map(m => m.departmentId)).toEqual(["d2"]);
    expect(data.roles).toContainEqual({ employeeId: "employee", role: "MANAGER" });
    expect(data.roles).toContainEqual({ employeeId: "admin", role: "ADMIN" });
    await change({ action: "department.save", id: "d2", name: "운영", managerId: "" });
    data = await getConfiguration(db, admin);
    expect(data.managed.filter(m => m.employeeId === "employee")).toHaveLength(0);
    expect(data.roles).not.toContainEqual({ employeeId: "employee", role: "MANAGER" });
    expect(data.roles).toContainEqual({ employeeId: "employee", role: "EMPLOYEE" });
    expect(data.departments.find(d => d.id === "d2")?.managerId).toBeNull();
  });
  it("새 부서에서도 부서장을 함께 지정하고 비활성 직원 지정은 차단한다", async () => {
    const { id } = await change({ action: "department.save", name: "신설", managerId: "employee" });
    const data = await getConfiguration(db, admin);
    expect(data.managed).toContainEqual({ employeeId: "employee", departmentId: id });
    await change({ action: "employee.status", id: "employee", active: false });
    await expect(change({ action: "department.save", id, name: "신설", managerId: "employee" })).rejects.toThrow("활성");
    await expect(change({ action: "employee.save", id: "employee", name: "employee", roles: ["MANAGER"], departmentIds: [id] })).rejects.toThrow("활성");
    expect((await getConfiguration(db, admin)).departments.find(d => d.id === id)?.managerId).toBeNull();
  });
  it("CLI도 동일한 계정 보호·근무지·정책 검증을 사용한다", async () => {
    const run = (script: string, args: string[], input?: string) => spawnSync(process.execPath, ["--import", "tsx", script, ...args], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL }, encoding: "utf8", input });
    const created = run("scripts/accounts.ts", ["create", "cli@example.com", "CLI 직원", "EMPLOYEE", "개발"], initialPassword);
    expect(created.status, created.stderr).toBe(0);
    expect(run("scripts/accounts.ts", ["disable", "admin@example.com"]).status).toBe(1);
    const office = run("scripts/attendance-setup.ts", ["workplace", "cli-office", "CLI 근무지", "37", "127", "10.0.0.0/8"]);
    expect(office.status, office.stderr).toBe(0);
    expect((await getConfiguration(db, admin)).workplaces.some(w => w.id === "cli-office")).toBe(true);
    const assigned = run("scripts/attendance-setup.ts", ["assign", "cli@example.com", future(2)]);
    expect(assigned.status, assigned.stderr).toBe(0);
  });
  it("비관리자·오래된 수정·마지막 관리자 변경을 차단한다", async () => {
    await expect(getConfiguration(db, employee)).rejects.toMatchObject({ status: 403 });
    await expect(changeConfiguration(db, employee, {})).rejects.toMatchObject({ status: 403 });
    await expect(change({ action: "employee.status", id: "admin", active: false })).rejects.toThrow("마지막");
    await expect(change({ action: "employee.save", id: "admin", name: "admin", roles: ["EMPLOYEE"], departmentIds: [] })).rejects.toThrow("마지막");
    await expect(change({ action: "department.save", name: "신규", revision: "old" })).rejects.toMatchObject({ status: 409 });
  });
  it("동시 저장 중 하나만 반영하고 부서 순환을 차단한다", async () => {
    const revision = (await getConfiguration(db, admin)).revision;
    const results = await Promise.allSettled(["A", "B"].map(name => changeConfiguration(db, admin, { action: "department.save", name, revision })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    await change({ action: "department.save", id: "d2", name: "운영", parentId: "d1" });
    await expect(change({ action: "department.save", id: "d1", name: "개발", parentId: "d2" })).rejects.toThrow("순환");
  });
  it("계정을 발급하고 정보·담당 부서 수정과 세션 폐기를 처리한다", async () => {
    const created = await change({ action: "employee.create", name: "신규 직원", email: "NEW2@example.com", employeeNo: "N2", password: initialPassword, roles: ["MANAGER"], departmentIds: ["d1", "d2"], departmentId: "d1" });
    let data = await getConfiguration(db, admin);
    const p = data.people.find(p => p.id === created.id)!;
    expect(p.email).toBe("new2@example.com"); expect(p.mustChangePassword).toBe(true);
    await change({ action: "department.save", id: "d1", name: "개발", managerId: p.id });
    await expect(change({ action: "employee.create", name: "중복", email: "duplicate@example.com", employeeNo: "N2", password: initialPassword, roles: ["EMPLOYEE"], departmentIds: [] })).rejects.toThrow();
    expect((await pool.query("select id from auth_users where email='duplicate@example.com'")).rowCount).toBe(0);
    expect(JSON.stringify(data)).not.toContain(initialPassword);
    await pool.query("insert into auth_sessions(id,token,user_id,expires_at) values('session','token',$1,now()+interval '1 hour')", [p.userId]);
    await change({ action: "employee.save", id: p.id, name: "수정", roles: ["EMPLOYEE"], departmentIds: [], departmentId: "d2" });
    expect((await pool.query("select count(*)::int n from auth_sessions where user_id=$1", [p.userId])).rows[0].n).toBe(0);
    data = await getConfiguration(db, admin); expect(data.managed.filter(m => m.employeeId === p.id)).toHaveLength(0);
    expect(data.departments.find(d => d.id === "d1")?.managerId).toBeNull();
    await change({ action: "password.reset", id: p.id, password: "Another-password-123!" });
    const credentials = await pool.query("select password from auth_accounts where user_id=$1", [p.userId]);
    expect(await verifyPassword({ hash: credentials.rows[0].password, password: "Another-password-123!" })).toBe(true);
    await change({ action: "employee.status", id: p.id, active: false });
    expect((await getConfiguration(db, admin)).people.find(v => v.id === p.id)?.active).toBe(false);
    await change({ action: "employee.status", id: p.id, active: true });
  });
  it("잘못된 역할이면 계정 전체 생성을 롤백한다", async () => {
    await expect(change({ action: "employee.create", name: "bad", email: "bad@example.com", password: initialPassword, roles: ["MANAGER"], departmentIds: [] })).rejects.toThrow();
    expect((await pool.query("select id from auth_users where email='bad@example.com'")).rowCount).toBe(0);
  });
  it("근무지와 IPv4/IPv6를 저장하고 잘못된 CIDR이면 전체 롤백한다", async () => {
    await change({ action: "workplace.save", id: "office", name: "새 본사", latitude: "37", longitude: "127", networks: ["10.0.0.0/8", "2001:db8::/32"] });
    const before = await getConfiguration(db, admin);
    expect(before.workplaces[0].gpsRadiusMeters).toBe(100);
    await expect(change({ action: "workplace.save", id: "office", name: "실패", latitude: "38", longitude: "128", networks: ["10.0.0.1/8"] })).rejects.toThrow();
    expect((await getConfiguration(db, admin)).revision).toBe(before.revision);
  });
  it("동일 정책 새 버전은 배정을 원자적으로 전환한다", async () => {
    const start = future(2);
    const { id } = await change({ action: "policy.create", name: "기본", effectiveFrom: start });
    const data = await getConfiguration(db, admin);
    expect(data.policies.find(p => p.id === id)?.version).toBe(2);
    expect(data.policies.find(p => p.id === "standard")?.effectiveTo).toBe(start);
    expect(data.assignments.filter(a => a.workPolicyId === id)).toHaveLength(4);
    expect(data.assignments.find(a => a.id === "employee")?.effectiveTo).toBe(start);
  });
  it("정책 새 버전과 미래 배정 전환을 보존하며 중복·범위 이탈을 차단한다", async () => {
    const start = future(2), end = future(8);
    const { id } = await change({ action: "policy.create", name: "신규 정책", effectiveFrom: start, effectiveTo: end });
    const data = await getConfiguration(db, admin), policy = data.policies.find(p => p.id === id)!;
    expect(policy.version).toBe(1); expect(policy.halfDayBreakMinutes).toBeNull(); expect(policy.holidayMultiplier).toBeNull();
    expect(policy.unresolvedPolicies).toContain("ALLOCATION");
    await expect(change({ action: "policy.assign", employeeId: "employee", workPolicyId: id, effectiveFrom: start })).rejects.toThrow("유효 기간");
    await change({ action: "policy.assign", employeeId: "employee", workPolicyId: id, effectiveFrom: start, effectiveTo: end });
    const after = await getConfiguration(db, admin);
    expect(after.assignments.find(a => a.id === "employee")?.effectiveTo).toBe(start);
    await expect(change({ action: "policy.assign", employeeId: "employee", workPolicyId: id, effectiveFrom: start, effectiveTo: end })).rejects.toThrow("겹칩니다");
    expect(after.policies.find(p => p.id === "standard")?.version).toBe(1);
  });
});

it("소급 미리보기 후 구간 안만 교체하고 이전 정책을 복원한다", async () => {
  await pool.query("INSERT INTO work_policies(id,name,version,effective_from) VALUES('retro','변경 정책',1,'2020-01-01')");
  const input = {action:"policy.assign",employeeIds:["employee"],workPolicyId:"retro",effectiveFrom:"2024-11-04",effectiveTo:"2024-11-09",reason:"정책 적용 누락"};
  const result = await change({...input,preview:true});
  if (!("preview" in result) || !result.preview) throw new Error("미리보기 누락");
  await expect(change({...input,review:"outdated"})).rejects.toThrow("다시 확인");
  await change({...input,review:result.preview.revision});
  const rows = (await getConfiguration(db,admin)).assignments.filter(a => a.employeeId === "employee").sort((a,b)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
  expect(rows.map(a=>[a.workPolicyId,a.effectiveFrom,a.effectiveTo])).toEqual([["standard","2020-01-01","2024-11-04"],["retro","2024-11-04","2024-11-09"],["standard","2024-11-09",null]]);
});

it("종료일 없이 소급 배정하면 이후 기존 배정을 모두 대체하고 무기한 적용한다", async () => {
  await pool.query("INSERT INTO work_policies(id,name,version,effective_from) VALUES('retro-open','무기한 정책',1,'2020-01-01')");
  const input = {action:"policy.assign",employeeIds:["employee"],workPolicyId:"retro-open",effectiveFrom:"2024-11-04",reason:"정책 적용 누락"};
  const result = await change({...input,preview:true});
  if (!("preview" in result) || !result.preview) throw new Error("미리보기 누락");
  await change({...input,review:result.preview.revision});
  const rows = (await getConfiguration(db,admin)).assignments.filter(a => a.employeeId === "employee").sort((a,b)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
  expect(rows.map(a=>[a.workPolicyId,a.effectiveFrom,a.effectiveTo])).toEqual([["standard","2020-01-01","2024-11-04"],["retro-open","2024-11-04",null]]);
});
