import type pg from "pg";
import { requireRole, type User } from "../auth";
import { query } from "../db";

/** Always called inside the same transaction as the action, so neither can exist without the other. */
export async function audit(
  client: pg.PoolClient, user: User, companyId: string, action: string,
  sopId: string, versionNo: number, details: object = {},
) {
  await client.query(
    "INSERT INTO audit_events (actor_id, company_id, action, sop_id, version_no, details) VALUES ($1,$2,$3,$4,$5,$6)",
    [user.id, companyId, action, sopId, versionNo, details]);
}

export async function listAudit(user: User, companyId: string, before?: number) {
  requireRole(user, companyId, "admin");
  const items = await query<{ id: string; at: Date; actor: string; action: string; sop_id: string; version_no: number; details: object }>(
    `SELECT e.id, e.at, u.name AS actor, e.action, e.sop_id, e.version_no, e.details
       FROM audit_events e JOIN users u ON u.id = e.actor_id
      WHERE e.company_id = $1 AND ($2::bigint IS NULL OR e.id < $2)
      ORDER BY e.id DESC LIMIT 50`, [companyId, before ?? null]);
  return { items, nextBefore: items.length === 50 ? Number(items[49].id) : null };
}
