/**
 * Measures the compliance report on the load data, before and after optimisation.
 * "Before": the straightforward query (join everything, GROUP BY, OFFSET) without report indexes.
 * "After":  the query the app really runs, with the indexes from 002_report_indexes.sql.
 * It drops and recreates indexes, so run it only against a test database.
 */
import { readFile } from "node:fs/promises";
import pg from "pg";
import type { User } from "../src/lib/auth";
import { closePool, query } from "../src/lib/db";
import { complianceReport } from "../src/lib/services/report";
import { seedLoad } from "./seed-load";

const REQUESTS = Number(process.env.LOAD_REQUESTS ?? 100);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 10);

const BASELINE = `
  SELECT s.id, v.title, count(DISTINCT m.user_id) AS eligible, count(DISTINCT a.user_id) AS acknowledged
    FROM sops s
    JOIN sop_versions v ON v.sop_id = s.id AND v.version_no = s.published_version_no
    LEFT JOIN memberships m ON m.company_id = s.company_id AND m.role = 'employee' AND m.left_at IS NULL
    LEFT JOIN acknowledgements a ON a.sop_id = s.id AND a.user_id = m.user_id AND a.version_no >= s.required_version_no
   WHERE s.company_id = $1 AND s.deleted_at IS NULL AND s.archived_at IS NULL AND s.first_published_at IS NOT NULL
   GROUP BY s.id, v.title
   ORDER BY s.first_published_at, s.id
   LIMIT 20 OFFSET 0`;

async function measure(label: string, requests: number, work: () => Promise<unknown>) {
  await work(); // warm the cache so both runs are compared fairly
  const times: number[] = [];
  let started = 0;
  const begin = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (started++ < requests) {
      const t = performance.now();
      await work();
      times.push(performance.now() - t);
    }
  }));
  const seconds = (performance.now() - begin) / 1000;
  times.sort((a, b) => a - b);
  const at = (p: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]);
  console.log(`| ${label} | ${times.length} | ${at(0.5)} ms | ${at(0.95)} ms | ${at(1)} ms | ${(times.length / seconds).toFixed(1)} |`);
}

const adminUrl = process.env.ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error("ADMIN_DATABASE_URL is required");
await seedLoad(adminUrl);

const owner = new pg.Client({ connectionString: adminUrl });
await owner.connect();
const [company] = await query<{ id: string }>("SELECT id FROM companies WHERE name = 'Load A'");
const admin: User = {
  id: "", name: "", email: "",
  memberships: [{ companyId: company.id, companyName: "Load A", role: "admin" }],
};

console.log(`\nconcurrency ${CONCURRENCY}, first page of 20 SOPs\n`);
console.log("| Run | Requests | p50 | p95 | max | req/s |\n|---|---|---|---|---|---|");

const indexSql = await readFile(new URL("../db/migrations/002_report_indexes.sql", import.meta.url), "utf8");
await owner.query("DROP INDEX IF EXISTS memberships_employees, acknowledgements_report, sops_report");
await owner.query("ANALYZE");
try {
  await measure("Before", Math.min(REQUESTS, 30), () => query(BASELINE, [company.id]));
} finally {
  await owner.query(indexSql);
  await owner.query("VACUUM ANALYZE");
}
await measure("After", REQUESTS, () => complianceReport(admin, company.id));

await owner.end();
await closePool();
