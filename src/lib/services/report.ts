import { requireRole, UUID, type User } from "../auth";
import { query } from "../db";
import { invalid } from "../errors";

export type ReportRow = {
  sopId: string; title: string; versionNo: number; eligible: number; acknowledged: number; percent: number;
};

// The cursor is the sort key of the last row seen. New publications sort after it,
// so rows never shift between pages the way they do with OFFSET.
const encode = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString("base64url");
function decode(cursor: string): [string, string] {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!at || Number.isNaN(Date.parse(at)) || !UUID.test(id ?? "")) throw invalid("Bad page cursor.");
  return [at, id];
}

/**
 * Denominator: people who are employees of this company right now.
 * New joiners count (they must read it too); leavers drop out, but their records are kept.
 */
export async function complianceReport(user: User, companyId: string, cursor?: string, limit = 20) {
  requireRole(user, companyId, "admin");
  const size = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  const [at, id] = cursor ? decode(cursor) : [null, null];
  const rows = await query<{
    id: string; title: string; published_version_no: number; at: string; eligible: number; acknowledged: number;
  }>(
    `WITH page AS (
       SELECT id, published_version_no, required_version_no, first_published_at
         FROM sops
        WHERE company_id = $1 AND deleted_at IS NULL AND archived_at IS NULL AND first_published_at IS NOT NULL
          AND ($2::timestamptz IS NULL OR (first_published_at, id) > ($2::timestamptz, $3::uuid))
        ORDER BY first_published_at, id
        LIMIT $4
     ), employees AS MATERIALIZED (
       SELECT user_id FROM memberships WHERE company_id = $1 AND role = 'employee' AND left_at IS NULL
     )
     SELECT p.id, v.title, p.published_version_no, p.first_published_at::text AS at,
            (SELECT count(*) FROM employees)::int AS eligible,
            (SELECT count(DISTINCT a.user_id) FROM acknowledgements a JOIN employees e USING (user_id)
              WHERE a.sop_id = p.id AND a.version_no >= p.required_version_no)::int AS acknowledged
       FROM page p
       JOIN sop_versions v ON v.sop_id = p.id AND v.version_no = p.published_version_no
      ORDER BY p.first_published_at, p.id`,
    [companyId, at, id, size + 1]);
  const items: ReportRow[] = rows.slice(0, size).map((r) => ({
    sopId: r.id, title: r.title, versionNo: r.published_version_no, eligible: r.eligible,
    acknowledged: r.acknowledged,
    percent: r.eligible === 0 ? 0 : Math.round((r.acknowledged / r.eligible) * 1000) / 10,
  }));
  const last = rows[size - 1];
  return { items, nextCursor: rows.length > size ? encode(last.at, last.id) : null };
}
