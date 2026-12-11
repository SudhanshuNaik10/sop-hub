import { requireRole, type User } from "../auth";
import { query } from "../db";

/** Admins search the latest version; employees search only published, live SOPs. */
export async function searchSops(user: User, companyId: string, text: string) {
  const { role } = requireRole(user, companyId);
  if (!text.trim()) return [];
  return query<{ id: string; title: string; snippet: string; rank: number }>(
    `SELECT s.id, v.title, ts_rank(v.search, q) AS rank,
            ts_headline('english', v.body, q, 'MaxWords=30, MinWords=10, StartSel="", StopSel=""') AS snippet
       FROM websearch_to_tsquery('english', $2) q
       JOIN sop_versions v ON v.search @@ q AND v.company_id = $1
       JOIN sops s ON s.id = v.sop_id
        AND v.version_no = CASE WHEN $3 THEN s.latest_version_no ELSE s.published_version_no END
      WHERE s.deleted_at IS NULL AND ($3 OR s.archived_at IS NULL)
      ORDER BY rank DESC, v.title LIMIT 50`, [companyId, text, role === "admin"]);
}
