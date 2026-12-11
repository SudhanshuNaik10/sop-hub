import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import type { User } from "../src/lib/auth";
import { closePool, query } from "../src/lib/db";
import { createSop, publishSop } from "../src/lib/services/sops";

export const DEMO_PASSWORD = "Demo@12345";
const COMPANIES = ["Northwind", "Bluepeak", "Cedar"];
const SOPS = [
  ["Fire evacuation", "When the alarm sounds, leave by the nearest marked exit. Do not use lifts. Assemble in the car park and report to the fire marshal."],
  ["Customer data handling", "Never share customer data over personal messaging apps. Lock your screen when away. Report any data leak within one hour."],
  ["Leave requests", "Request planned leave at least seven days in advance. Inform your shift lead by phone for sick leave before the shift starts."],
];

async function ensureUser(email: string, name: string, shift: string, hash: string) {
  const [user] = await query<{ id: string }>(
    `INSERT INTO users (email, name, shift, password_hash) VALUES ($1,$2,$3,$4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [email, name, shift, hash]);
  return user.id;
}

export async function seed() {
  const [existing] = await query("SELECT 1 FROM users WHERE email = 'admin@northwind.test'");
  if (existing) return console.log("demo data already present");
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const join = (userId: string, companyId: string, role: string) =>
    query("INSERT INTO memberships (user_id, company_id, role) VALUES ($1,$2,$3)", [userId, companyId, role]);

  const ids: string[] = [];
  for (const name of COMPANIES) {
    const [company] = await query<{ id: string }>("INSERT INTO companies (name) VALUES ($1) RETURNING id", [name]);
    ids.push(company.id);
    const slug = name.toLowerCase();
    const adminId = await ensureUser(`admin@${slug}.test`, `${name} Admin`, "india", hash);
    // A second admin, to demonstrate an edit conflict.
    const admin2 = await ensureUser(`admin2@${slug}.test`, `${name} Admin Two`, "uk", hash);
    const employee = await ensureUser(`employee@${slug}.test`, `${name} Employee`, "uk", hash);
    await join(adminId, company.id, "admin");
    await join(admin2, company.id, "admin");
    await join(employee, company.id, "employee");

    const actor: User = {
      id: adminId, name: `${name} Admin`, email: `admin@${slug}.test`,
      memberships: [{ companyId: company.id, companyName: name, role: "admin" }],
    };
    for (const [title, body] of SOPS) {
      const sop = await createSop(actor, company.id, { title, body });
      await publishSop(actor, company.id, sop.id, { versionNo: 1, requiresAck: true });
    }
  }
  // One person working for two companies.
  const both = await ensureUser("multi@sophub.test", "Multi Company", "india", hash);
  await join(both, ids[0], "employee");
  await join(both, ids[1], "admin");
  console.log("demo data created");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seed();
  await closePool();
}
