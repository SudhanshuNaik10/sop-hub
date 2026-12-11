import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { query } from "./db";
import { AppError, forbidden, notFound } from "./errors";

export type Role = "admin" | "employee";
export type Membership = { companyId: string; companyName: string; role: Role };
export type User = { id: string; name: string; email: string; memberships: Membership[] };

export const SESSION_COOKIE = "sop_session";
export const SESSION_HOURS = 12;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
// Compared against when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

export async function login(email: string, password: string): Promise<string> {
  const [user] = await query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE email = $1", [email.trim().toLowerCase()]);
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, "Wrong email or password.");
  const token = randomBytes(32).toString("base64url");
  await query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))",
    [hashToken(token), user.id, SESSION_HOURS]);
  return token;
}

export async function logout(token: string) {
  await query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
}

/** Memberships are read on every request, so removing someone takes effect immediately. */
export async function userForToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const rows = await query<{
    id: string; name: string; email: string;
    company_id: string | null; company_name: string | null; role: Role | null;
  }>(
    `SELECT u.id, u.name, u.email, m.company_id, c.name AS company_name, m.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN memberships m ON m.user_id = u.id AND m.left_at IS NULL
       LEFT JOIN companies c ON c.id = m.company_id
      WHERE s.token_hash = $1 AND s.expires_at > now()
      ORDER BY c.name`, [hashToken(token)]);
  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    name: rows[0].name,
    email: rows[0].email,
    memberships: rows.filter((r) => r.company_id).map((r) => ({
      companyId: r.company_id!, companyName: r.company_name!, role: r.role!,
    })),
  };
}

/**
 * The single authorisation gate. Every company-scoped service calls it first,
 * and every query after it also filters by company_id.
 */
export function requireRole(user: User, companyId: string, needed: Role | "member" = "member"): Membership {
  const membership = user.memberships.find((m) => m.companyId === companyId);
  if (!membership) throw notFound();
  if (needed === "admin" && membership.role !== "admin") throw forbidden();
  return membership;
}

export function requireUuid(value: string) {
  if (!UUID.test(value)) throw notFound();
  return value;
}
