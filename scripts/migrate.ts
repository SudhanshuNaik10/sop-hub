import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import pg from "pg";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");

/** Runs as the database owner. The app itself connects as the restricted sop_app role. */
export async function migrate(adminUrl: string, appPassword: string) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(727001)");
    const role = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'sop_app'");
    const password = client.escapeLiteral(appPassword);
    await client.query(`${role.rowCount ? "ALTER" : "CREATE"} ROLE sop_app LOGIN PASSWORD ${password}`);
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)");
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      const done = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [name]);
      if (done.rowCount) continue;
      await client.query("BEGIN");
      await client.query(await readFile(path.join(dir, name), "utf8"));
      await client.query("INSERT INTO schema_migrations VALUES ($1)", [name]);
      await client.query("COMMIT");
      console.log(`applied ${name}`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.ADMIN_DATABASE_URL;
  const password = process.env.APP_DB_PASSWORD;
  if (!url || !password) throw new Error("ADMIN_DATABASE_URL and APP_DB_PASSWORD are required");
  await migrate(url, password);
}
