import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { closePool } from "../src/lib/db";
import { migrate } from "./migrate";
import { seed } from "./seed";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const adminUrl = process.env.ADMIN_DATABASE_URL;
const appPassword = process.env.APP_DB_PASSWORD;
if (!adminUrl || !appPassword || !process.env.DATABASE_URL) {
  throw new Error("ADMIN_DATABASE_URL, APP_DB_PASSWORD, and DATABASE_URL must be set in .env");
}

await migrate(adminUrl, appPassword);
await seed();
await closePool();

const children: ChildProcess[] = [];
const port = process.env.PORT ?? "3000";

function startProcess(label: string, command: string, args: string[]) {
  const child = spawn(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, PORT: port },
  });
  child.on("exit", (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

console.log(`Starting Next.js dev server on http://localhost:${port}...`);
const web = startProcess("web", "npx", ["next", "dev", "-p", port]);

if (process.env.REMINDER_INTERVAL_SECONDS) {
  console.log("Starting reminder worker...");
  startProcess("worker", "npx", ["tsx", "scripts/worker.ts"]);
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("\nShutting down local services...");
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

web.on("exit", () => {
  shutdown();
});
