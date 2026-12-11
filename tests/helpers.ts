import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { PDFDocument } from "pdf-lib";
import { expect } from "vitest";
import { login, userForToken, type Role } from "@/lib/auth";
import { query } from "@/lib/db";

const hash = bcrypt.hashSync("pw", 4);

export async function company() {
  const [row] = await query<{ id: string }>("INSERT INTO companies (name) VALUES ($1) RETURNING id", [`C ${randomUUID()}`]);
  return row.id;
}

export async function person(memberships: [string, Role][], shift = "india") {
  const email = `${randomUUID()}@test.local`;
  const [row] = await query<{ id: string }>(
    "INSERT INTO users (email, name, password_hash, shift) VALUES ($1,$2,$3,$4) RETURNING id",
    [email, email.slice(0, 8), hash, shift]);
  for (const [companyId, role] of memberships) {
    await query("INSERT INTO memberships (user_id, company_id, role) VALUES ($1,$2,$3)", [row.id, companyId, role]);
  }
  const token = await login(email, "pw");
  return { ...(await userForToken(token))!, token };
}

export async function status(promise: Promise<unknown>, expected: number) {
  await expect(promise).rejects.toMatchObject({ status: expected });
}

export async function pdf() {
  const doc = await PDFDocument.create();
  doc.addPage();
  return Buffer.from(await doc.save());
}
