import { readFile } from "node:fs/promises";
import { afterAll, expect, it } from "vitest";
import { testPool } from "../fixtures";
import { seedPayroll } from "../payroll-fixtures";
const pool = testPool();
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { getDb } = await import("../../src/db");
const { runPayroll } = await import("../../src/modules/payroll/calculation-service");
afterAll(async () => { await pool.end(); await (globalThis as unknown as { wmsPool?: import("pg").Pool }).wmsPool?.end(); });
it("기존 시급·계약을 경계별로 통합하고 공백·원문·확정 정산을 보존한다", async () => {
  await seedPayroll(pool);
  const saved = await runPayroll(getDb(), { employeeId: "admin", userId: "admin", name: "admin", email: "admin@example.com", roles: ["ADMIN"], departmentIds: [], mustChangePassword: false }, "employee", "2026-11");
  await pool.query("UPDATE payroll.payroll_calculations SET status='FINALIZED' WHERE id=$1", [saved.calculation.id]);
  await pool.query("UPDATE payroll.payroll_periods SET status='FINALIZED',finalized_at=now() WHERE id=$1", [saved.calculation.payrollPeriodId]);
  const original = (await pool.query("SELECT * FROM payroll.payroll_calculations")).rows;
  const lines = (await pool.query("SELECT * FROM payroll.payroll_line_items ORDER BY id")).rows;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Restore the pre-0013 source shape inside a rollback-only transaction.
    await client.query("DROP TABLE payroll.compensation_migration_archives; DROP FUNCTION protect_compensation_archive(); ALTER TABLE payroll.compensation_contracts DROP COLUMN hourly_rate");
    await client.query("CREATE TABLE payroll.hourly_rate_histories(id text PRIMARY KEY,employee_id text NOT NULL,hourly_rate numeric NOT NULL,effective_from date NOT NULL,effective_to date)");
    await client.query("INSERT INTO payroll.hourly_rate_histories VALUES('old-rate','employee',10000.123456789,'2020-01-01','2026-11-14'),('new-rate','employee',20000,'2026-11-15',NULL),('orphan','manager',30000,'2020-01-01',NULL)");
    await client.query("INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from) VALUES('missing-rate','admin','2020-01-01')");
    await client.query(await readFile(new URL("../../drizzle/0013_contract-hourly-rate.sql", import.meta.url), "utf8"));
    const contracts = (await client.query("SELECT id,hourly_rate,effective_from::text,effective_to::text FROM payroll.compensation_contracts WHERE employee_id='employee' ORDER BY effective_from")).rows;
    expect(contracts.map(c => [c.hourly_rate, c.effective_from, c.effective_to])).toEqual([
      ["10000.123456789", "2020-01-01", "2026-11-14"], [null, "2026-11-14", "2026-11-15"], ["20000", "2026-11-15", null],
    ]);
    expect(contracts[0].id).toBe("contract");
    expect((await client.query("SELECT hourly_rate FROM payroll.compensation_contracts WHERE id='missing-rate'")).rows[0].hourly_rate).toBeNull();
    const archive = (await client.query("SELECT snapshot FROM payroll.compensation_migration_archives")).rows[0].snapshot;
    expect(archive.rates).toHaveLength(3); expect(archive.contracts).toHaveLength(2);
    expect((await client.query("SELECT to_regclass('payroll.hourly_rate_histories') AS name")).rows[0].name).toBeNull();
    expect((await client.query("SELECT * FROM payroll.payroll_calculations")).rows).toEqual(original);
    expect((await client.query("SELECT * FROM payroll.payroll_line_items ORDER BY id")).rows).toEqual(lines);
    await client.query("SAVEPOINT archive_guard");
    await expect(client.query("DELETE FROM payroll.compensation_migration_archives")).rejects.toMatchObject({ code: "23514" });
    await client.query("ROLLBACK TO SAVEPOINT archive_guard");
  } finally { await client.query("ROLLBACK"); client.release(); }
});
