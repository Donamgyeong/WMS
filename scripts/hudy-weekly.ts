import { config } from "dotenv";
import { Pool } from "pg";
import { setTimeout } from "node:timers/promises";
import { syncWeekly } from "../src/modules/integrations/hudy/weekly";
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
async function main() {
  if (!process.env.HUDY_API_KEY?.trim() || !process.env.DATABASE_URL) throw new Error("DATABASE_URL, HUDY_API_KEY are required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => controller.abort());
  try {
    do {
      try { await syncWeekly(pool); }
      catch { console.error("HuDy scheduler unavailable; retrying next poll"); }
      if (process.argv.includes("--once")) break;
      try { await setTimeout(60000, undefined, { signal: controller.signal }); } catch { break; }
    } while (!controller.signal.aborted);
  } finally { await pool.end(); }
}
main().catch(() => { console.error("HuDy scheduler requires DATABASE_URL and HUDY_API_KEY"); process.exitCode = 1; });
