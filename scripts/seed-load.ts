import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import pg from "pg";

/** 50,000 employees, 200 SOPs and about 2 million acknowledgements across three "Load" companies. */
export async function seedLoad(adminUrl: string) {
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    const present = await db.query("SELECT 1 FROM companies WHERE name = 'Load A'");
    if (present.rowCount) return console.log("load data already present");
    const hash = await bcrypt.hash("Demo@12345", 10);
    await db.query("BEGIN");
    await db.query("INSERT INTO companies (name) VALUES ('Load A'), ('Load B'), ('Load C')");
    await db.query(
      `INSERT INTO users (email, name, password_hash, shift)
       SELECT 'load' || g || '@load.test', 'Load User ' || g, $1, CASE WHEN g % 2 = 0 THEN 'uk' ELSE 'india' END
         FROM generate_series(1, 50000) g`, [hash]);
    await db.query(
      `INSERT INTO users (email, name, password_hash) VALUES ('admin@load.test', 'Load Admin', $1)`, [hash]);
    await db.query(
      `INSERT INTO memberships (user_id, company_id, role, joined_at)
       SELECT u.id, c.id, 'employee', now() - interval '30 days'
         FROM (SELECT id, row_number() OVER (ORDER BY email) AS n FROM users WHERE email LIKE 'load%@load.test') u
         JOIN (SELECT id, row_number() OVER (ORDER BY name) - 1 AS k FROM companies WHERE name LIKE 'Load %') c
           ON c.k = u.n % 3`);
    await db.query(
      `INSERT INTO memberships (user_id, company_id, role)
       SELECT u.id, c.id, 'admin' FROM users u, companies c WHERE u.email = 'admin@load.test' AND c.name LIKE 'Load %'`);
    await db.query(
      `INSERT INTO sops (company_id, published_version_no, required_version_no, required_since, first_published_at)
       SELECT c.id, 1, 1, now() - interval '10 days', now() - interval '10 days' + g * interval '1 second'
         FROM generate_series(1, 200) g
         JOIN (SELECT id, row_number() OVER (ORDER BY name) - 1 AS k FROM companies WHERE name LIKE 'Load %') c
           ON c.k = g % 3`);
    await db.query(
      `INSERT INTO sop_versions (sop_id, company_id, version_no, title, body, created_by)
       SELECT s.id, s.company_id, 1, 'Load SOP ' || left(s.id::text, 8), 'Procedure text for load testing.', a.id
         FROM sops s JOIN companies c ON c.id = s.company_id AND c.name LIKE 'Load %'
         CROSS JOIN (SELECT id FROM users WHERE email = 'admin@load.test') a`);
    // Roughly 60% of employees have acknowledged each SOP.
    await db.query(
      `INSERT INTO acknowledgements (user_id, company_id, sop_id, version_id, version_no, user_name, user_email, content_sha256)
       SELECT m.user_id, m.company_id, v.sop_id, v.id, 1, 'Load User', 'load@load.test', 'seed'
         FROM sop_versions v
         JOIN companies c ON c.id = v.company_id AND c.name LIKE 'Load %'
         JOIN memberships m ON m.company_id = v.company_id AND m.role = 'employee'
        WHERE abs(hashtext(m.user_id::text || v.sop_id::text) % 100) < 60`);
    await db.query("COMMIT");
    await db.query("VACUUM ANALYZE");
    console.log("load data created");
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is required");
  await seedLoad(url);
}
