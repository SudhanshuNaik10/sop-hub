import { createHash } from "node:crypto";
import type pg from "pg";
import { requireRole, requireUuid, type User } from "../auth";
import { query, tx, type Db } from "../db";
import { conflict, invalid, notFound } from "../errors";
import { assertRealPdf } from "../pdf";
import { audit } from "./audit";

export type SopInput = { title: string; body: string; changeNote?: string; fileIds?: string[] };

type SopRow = {
  id: string; company_id: string; latest_version_no: number; published_version_no: number | null;
  required_version_no: number | null; archived_at: Date | null; deleted_at: Date | null;
};

function clean(input: SopInput) {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title) throw invalid("Title is required.");
  if (!body) throw invalid("Content is required.");
  return { title, body, changeNote: (input.changeNote ?? "").trim(), fileIds: [...new Set(input.fileIds ?? [])] };
}

/** Locks the SOP row, so concurrent writers to the same SOP run one after another. */
async function lockSop(client: pg.PoolClient, companyId: string, sopId: string): Promise<SopRow> {
  const [sop] = await query<SopRow>(
    "SELECT * FROM sops WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE",
    [requireUuid(sopId), companyId], client);
  if (!sop) throw notFound();
  return sop;
}

async function assertCurrent(db: Db, sop: SopRow, baseVersionNo: number) {
  if (sop.latest_version_no === baseVersionNo) return;
  const [latest] = await query<{ name: string }>(
    `SELECT u.name FROM sop_versions v JOIN users u ON u.id = v.created_by
      WHERE v.sop_id = $1 AND v.version_no = $2`, [sop.id, sop.latest_version_no], db);
  throw conflict(
    `Not saved: ${latest?.name ?? "someone else"} saved version ${sop.latest_version_no} while you were working on ` +
    `version ${baseVersionNo}. Copy your changes, reload the page and apply them to the new version.`);
}

async function insertVersion(
  client: pg.PoolClient, user: User, companyId: string, sopId: string, versionNo: number,
  input: ReturnType<typeof clean>,
) {
  const [version] = await query<{ id: string }>(
    `INSERT INTO sop_versions (sop_id, company_id, version_no, title, body, change_note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [sopId, companyId, versionNo, input.title, input.body, input.changeNote, user.id], client);
  for (const fileId of input.fileIds) {
    const linked = await query(
      `INSERT INTO version_files (version_id, file_id)
       SELECT $1, id FROM files WHERE id = $2 AND company_id = $3 RETURNING file_id`,
      [version.id, requireUuid(fileId), companyId], client);
    if (linked.length === 0) throw invalid("One of the attachments does not exist in this company.");
  }
}

export async function createSop(user: User, companyId: string, input: SopInput) {
  requireRole(user, companyId, "admin");
  const data = clean(input);
  return tx(async (client) => {
    const [sop] = await query<{ id: string }>("INSERT INTO sops (company_id) VALUES ($1) RETURNING id", [companyId], client);
    await insertVersion(client, user, companyId, sop.id, 1, data);
    await audit(client, user, companyId, "create", sop.id, 1);
    return { id: sop.id, versionNo: 1 };
  });
}

/** Every edit adds a version. baseVersionNo is the version the editor started from. */
export async function editSop(user: User, companyId: string, sopId: string, baseVersionNo: number, input: SopInput) {
  requireRole(user, companyId, "admin");
  const data = clean(input);
  return tx(async (client) => {
    const sop = await lockSop(client, companyId, sopId);
    await assertCurrent(client, sop, baseVersionNo);
    const versionNo = sop.latest_version_no + 1;
    await insertVersion(client, user, companyId, sop.id, versionNo, data);
    await query("UPDATE sops SET latest_version_no = $2 WHERE id = $1", [sop.id, versionNo], client);
    await audit(client, user, companyId, "edit", sop.id, versionNo);
    return { id: sop.id, versionNo };
  });
}

/**
 * Publishing is where acknowledgements are reset (or kept).
 * requiresAck = true  : required_version_no moves to this version, so older acknowledgements stop counting.
 * requiresAck = false : a minor correction. required_version_no stays, so they keep counting.
 * Nothing is deleted either way; "reset" is only this pointer moving forward.
 */
export async function publishSop(
  user: User, companyId: string, sopId: string,
  options: { versionNo: number; requiresAck: boolean; reason?: string },
) {
  requireRole(user, companyId, "admin");
  const reason = (options.reason ?? "").trim();
  return tx(async (client) => {
    const sop = await lockSop(client, companyId, sopId);
    // The admin must have been looking at the newest version when pressing Publish.
    await assertCurrent(client, sop, options.versionNo);
    if (sop.published_version_no === options.versionNo && !sop.archived_at) {
      throw conflict("This version is already published.");
    }
    const alreadyPublished = sop.published_version_no === options.versionNo;
    // The first publication always needs acknowledgement.
    const requiresAck = sop.required_version_no === null || (options.requiresAck && !alreadyPublished);
    if (!requiresAck && !alreadyPublished && !reason) {
      throw invalid("Give a reason why staff do not need to acknowledge again.");
    }
    const requiredVersionNo = requiresAck ? options.versionNo : sop.required_version_no!;
    await query(
      `UPDATE sops SET published_version_no = $2, required_version_no = $3,
              required_since = CASE WHEN $4 THEN now() ELSE required_since END,
              first_published_at = COALESCE(first_published_at, now()), archived_at = NULL
        WHERE id = $1`,
      [sop.id, options.versionNo, requiredVersionNo, requiresAck], client);
    await query(
      `INSERT INTO publications (sop_id, company_id, version_no, requires_ack, required_version_no, reason, published_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [sop.id, companyId, options.versionNo, requiresAck, requiredVersionNo, reason, user.id], client);
    await audit(client, user, companyId, "publish", sop.id, options.versionNo, { requiresAck, reason });
    return { id: sop.id, versionNo: options.versionNo, requiresAck };
  });
}

export async function archiveSop(user: User, companyId: string, sopId: string) {
  requireRole(user, companyId, "admin");
  return tx(async (client) => {
    const sop = await lockSop(client, companyId, sopId);
    if (sop.archived_at) throw conflict("This SOP is already archived.");
    await query("UPDATE sops SET archived_at = now() WHERE id = $1", [sop.id], client);
    await audit(client, user, companyId, "archive", sop.id, sop.latest_version_no);
  });
}

/** "Delete" hides the SOP. Versions and acknowledgements stay, because they are legal evidence. */
export async function deleteSop(user: User, companyId: string, sopId: string) {
  requireRole(user, companyId, "admin");
  return tx(async (client) => {
    const sop = await lockSop(client, companyId, sopId);
    await query("UPDATE sops SET deleted_at = now() WHERE id = $1", [sop.id], client);
    await audit(client, user, companyId, "delete", sop.id, sop.latest_version_no);
  });
}

export async function listSops(user: User, companyId: string) {
  const { role } = requireRole(user, companyId);
  const admin = role === "admin";
  return query<{
    id: string; title: string; version_no: number; published_version_no: number | null;
    archived: boolean; acknowledged: boolean;
  }>(
    `SELECT s.id, v.title, v.version_no, s.published_version_no, s.archived_at IS NOT NULL AS archived,
            EXISTS (SELECT 1 FROM acknowledgements a WHERE a.user_id = $2 AND a.sop_id = s.id
                      AND a.version_no >= s.required_version_no) AS acknowledged
       FROM sops s
       JOIN sop_versions v ON v.sop_id = s.id
        AND v.version_no = CASE WHEN $3 THEN s.latest_version_no ELSE s.published_version_no END
      WHERE s.company_id = $1 AND s.deleted_at IS NULL
        AND ($3 OR (s.published_version_no IS NOT NULL AND s.archived_at IS NULL))
      ORDER BY v.title`, [companyId, user.id, admin]);
}

/** Admins see the latest version; employees only ever see the published one. */
export async function getSop(user: User, companyId: string, sopId: string) {
  const { role } = requireRole(user, companyId);
  const admin = role === "admin";
  const [sop] = await query<{
    id: string; version_id: string; version_no: number; title: string; body: string; change_note: string;
    published_version_no: number | null; required_version_no: number | null; archived: boolean; acknowledged: boolean;
  }>(
    `SELECT s.id, v.id AS version_id, v.version_no, v.title, v.body, v.change_note,
            s.published_version_no, s.required_version_no, s.archived_at IS NOT NULL AS archived,
            EXISTS (SELECT 1 FROM acknowledgements a WHERE a.user_id = $4 AND a.sop_id = s.id
                      AND a.version_no >= s.required_version_no) AS acknowledged
       FROM sops s
       JOIN sop_versions v ON v.sop_id = s.id
        AND v.version_no = CASE WHEN $3 THEN s.latest_version_no ELSE s.published_version_no END
      WHERE s.id = $1 AND s.company_id = $2 AND s.deleted_at IS NULL
        AND ($3 OR (s.published_version_no IS NOT NULL AND s.archived_at IS NULL))`,
    [requireUuid(sopId), companyId, admin, user.id]);
  if (!sop) throw notFound();
  const files = await query<{ id: string; filename: string; size: number }>(
    `SELECT f.id, f.filename, f.size FROM version_files vf JOIN files f ON f.id = vf.file_id
      WHERE vf.version_id = $1 ORDER BY f.filename`, [sop.version_id]);
  return { ...sop, files };
}

export async function listVersions(user: User, companyId: string, sopId: string) {
  requireRole(user, companyId, "admin");
  const rows = await query<{ version_no: number; title: string; body: string; change_note: string; author: string; created_at: Date }>(
    `SELECT v.version_no, v.title, v.body, v.change_note, u.name AS author, v.created_at
       FROM sop_versions v JOIN users u ON u.id = v.created_by
      WHERE v.sop_id = $1 AND v.company_id = $2 ORDER BY v.version_no DESC`,
    [requireUuid(sopId), companyId]);
  if (rows.length === 0) throw notFound();
  return rows;
}

export async function acknowledge(user: User, companyId: string, sopId: string, versionNo: number) {
  requireRole(user, companyId);
  return tx(async (client) => {
    // FOR SHARE: a publish cannot slip in between reading the published version and signing it.
    const [row] = await query<{ version_id: string; published_version_no: number; title: string; body: string }>(
      `SELECT v.id AS version_id, s.published_version_no, v.title, v.body
         FROM sops s
         JOIN sop_versions v ON v.sop_id = s.id AND v.version_no = s.published_version_no
        WHERE s.id = $1 AND s.company_id = $2 AND s.deleted_at IS NULL AND s.archived_at IS NULL
          FOR SHARE OF s`, [requireUuid(sopId), companyId], client);
    if (!row) throw notFound();
    if (row.published_version_no !== versionNo) {
      throw conflict("A newer version has been published. Reload the page, read it, then acknowledge.");
    }
    const hash = createHash("sha256").update(JSON.stringify([row.title, row.body])).digest("hex");
    const inserted = await query(
      `INSERT INTO acknowledgements (user_id, company_id, sop_id, version_id, version_no, user_name, user_email, content_sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (user_id, version_id) DO NOTHING RETURNING id`,
      [user.id, companyId, sopId, row.version_id, versionNo, user.name, user.email, hash], client);
    if (inserted.length > 0) await audit(client, user, companyId, "acknowledge", sopId, versionNo);
  });
}

/** Evidence export. Works for deleted and archived SOPs too. */
export async function listAcknowledgements(user: User, companyId: string, sopId: string) {
  requireRole(user, companyId, "admin");
  const [sop] = await query("SELECT 1 FROM sops WHERE id = $1 AND company_id = $2", [requireUuid(sopId), companyId]);
  if (!sop) throw notFound();
  return query<{ user_name: string; user_email: string; version_no: number; acknowledged_at: Date; content_sha256: string }>(
    `SELECT user_name, user_email, version_no, acknowledged_at, content_sha256
       FROM acknowledgements WHERE sop_id = $1 AND company_id = $2 ORDER BY version_no, acknowledged_at`,
    [sopId, companyId]);
}

export async function listDeletedSops(user: User, companyId: string) {
  requireRole(user, companyId, "admin");
  return query<{ id: string; title: string; deleted_at: Date }>(
    `SELECT s.id, v.title, s.deleted_at FROM sops s
       JOIN sop_versions v ON v.sop_id = s.id AND v.version_no = s.latest_version_no
      WHERE s.company_id = $1 AND s.deleted_at IS NOT NULL ORDER BY s.deleted_at DESC`, [companyId]);
}

export async function uploadFile(user: User, companyId: string, filename: string, bytes: Buffer) {
  requireRole(user, companyId, "admin");
  await assertRealPdf(bytes);
  const safeName = filename.replace(/[^\w. ()-]/g, "_").slice(-120) || "attachment.pdf";
  const [file] = await query<{ id: string; filename: string; size: number }>(
    `INSERT INTO files (company_id, filename, size, sha256, data, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, filename, size`,
    [companyId, safeName, bytes.length, createHash("sha256").update(bytes).digest("hex"), bytes, user.id]);
  return file;
}

/** Employees may download only files attached to a currently published version. */
export async function getFile(user: User, companyId: string, fileId: string) {
  const { role } = requireRole(user, companyId);
  const [file] = await query<{ filename: string; data: Buffer }>(
    `SELECT f.filename, f.data FROM files f
      WHERE f.id = $1 AND f.company_id = $2 AND ($3 OR EXISTS (
        SELECT 1 FROM version_files vf
          JOIN sop_versions v ON v.id = vf.version_id
          JOIN sops s ON s.id = v.sop_id AND s.published_version_no = v.version_no
         WHERE vf.file_id = f.id AND s.deleted_at IS NULL AND s.archived_at IS NULL))`,
    [requireUuid(fileId), companyId, role === "admin"]);
  if (!file) throw notFound();
  return file;
}
