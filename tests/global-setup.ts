import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate } from "../scripts/migrate";

/**
 * CI provides TEST_ADMIN_DATABASE_URL (an empty database).
 * Without it, a throwaway PostgreSQL is started from node_modules: nothing needs installing.
 */
export default async function setup() {
  let adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
  let stop = async () => {};
  if (!adminUrl) {
    const { default: EmbeddedPostgres } = await import("embedded-postgres");
    const dir = await mkdtemp(path.join(tmpdir(), "sop-hub-pg-"));
    const server = new EmbeddedPostgres({
      databaseDir: dir, port: 54329, user: "postgres", password: "postgres", persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {},
    });
    await server.initialise();
    await server.start();
    await server.createDatabase("sophub_test");
    adminUrl = "postgres://postgres:postgres@localhost:54329/sophub_test";
    stop = async () => {
      await server.stop();
      await rm(dir, { recursive: true, force: true });
    };
  }
  await migrate(adminUrl, "app_test_password");
  const appUrl = new URL(adminUrl);
  appUrl.username = "sop_app";
  appUrl.password = "app_test_password";
  process.env.ADMIN_DATABASE_URL = adminUrl;
  process.env.DATABASE_URL = appUrl.toString();
  return stop;
}
