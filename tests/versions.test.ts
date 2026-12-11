import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, query } from "@/lib/db";
import { listAudit } from "@/lib/services/audit";
import { complianceReport } from "@/lib/services/report";
import { searchSops } from "@/lib/services/search";
import * as sops from "@/lib/services/sops";
import { company, pdf, person, status } from "./helpers";

let c: string;
let admin: Awaited<ReturnType<typeof person>>, admin2: typeof admin, employee: typeof admin;

beforeAll(async () => {
  c = await company();
  admin = await person([[c, "admin"]]);
  admin2 = await person([[c, "admin"]]);
  employee = await person([[c, "employee"]]);
});
afterAll(closePool);

async function published(title: string, body = "Body text") {
  const sop = await sops.createSop(admin, c, { title, body });
  await sops.publishSop(admin, c, sop.id, { versionNo: 1, requiresAck: true });
  return sop.id;
}
const row = async (sopId: string) => (await complianceReport(admin, c, undefined, 100)).items.find((r) => r.sopId === sopId)!;

describe("concurrent edits", () => {
  it("accepts exactly one of two saves from the same version", async () => {
    const id = await published("Conflict");
    const results = await Promise.allSettled([
      sops.editSop(admin, c, id, 1, { title: "Conflict", body: "from admin one" }),
      sops.editSop(admin2, c, id, 1, { title: "Conflict", body: "from admin two" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409 });
    expect(rejected.reason.message).toMatch(/saved version 2/);
    expect(await sops.listVersions(admin, c, id)).toHaveLength(2);
  });

  it("refuses to publish a version the admin has not seen", async () => {
    const id = await published("Stale publish");
    await sops.editSop(admin, c, id, 1, { title: "Stale publish", body: "v2" });
    await status(sops.publishSop(admin2, c, id, { versionNo: 1, requiresAck: true }), 409);
  });
});

describe("acknowledgement reset", () => {
  it("resets on a major publish and carries over on a minor one", async () => {
    const id = await published("Reset");
    await sops.acknowledge(employee, c, id, 1);
    expect(await row(id)).toMatchObject({ acknowledged: 1, eligible: 1, percent: 100 });

    await sops.editSop(admin, c, id, 1, { title: "Reset", body: "typo fixed" });
    await status(sops.publishSop(admin, c, id, { versionNo: 2, requiresAck: false }), 400);
    await sops.publishSop(admin, c, id, { versionNo: 2, requiresAck: false, reason: "typo" });
    expect((await sops.getSop(employee, c, id)).acknowledged).toBe(true);
    expect((await row(id)).percent).toBe(100);

    await sops.editSop(admin, c, id, 2, { title: "Reset", body: "new rule" });
    await sops.publishSop(admin, c, id, { versionNo: 3, requiresAck: true });
    expect((await sops.getSop(employee, c, id)).acknowledged).toBe(false);
    expect((await row(id)).percent).toBe(0);
    await status(sops.acknowledge(employee, c, id, 2), 409);
    await sops.acknowledge(employee, c, id, 3);
    await sops.acknowledge(employee, c, id, 3); // double click: still one record
    expect(await sops.listAcknowledgements(admin, c, id)).toHaveLength(2);
  });

  it("requires acknowledgement on first publication whatever the caller says", async () => {
    const sop = await sops.createSop(admin, c, { title: "First", body: "x" });
    expect(await sops.publishSop(admin, c, sop.id, { versionNo: 1, requiresAck: false })).toMatchObject({ requiresAck: true });
  });
});

describe("denominator", () => {
  it("includes joiners and excludes leavers, keeping their evidence", async () => {
    const id = await published("People");
    await sops.acknowledge(employee, c, id, 1);
    const joiner = await person([[c, "employee"]]);
    expect(await row(id)).toMatchObject({ eligible: 2, acknowledged: 1, percent: 50 });
    await query("UPDATE memberships SET left_at = now() WHERE user_id = $1", [employee.id]);
    expect(await row(id)).toMatchObject({ eligible: 1, acknowledged: 0 });
    expect(await sops.listAcknowledgements(admin, c, id)).toHaveLength(1);
    await query("UPDATE memberships SET left_at = NULL WHERE user_id = $1", [employee.id]);
    await query("UPDATE memberships SET left_at = now() WHERE user_id = $1", [joiner.id]);
  });
});

describe("paging", () => {
  it("returns every existing SOP exactly once while new ones are published", async () => {
    const before = (await complianceReport(admin, c, undefined, 100)).items.map((r) => r.sopId);
    const seen: string[] = [];
    let cursor: string | undefined;
    let added = 0;
    do {
      const page = await complianceReport(admin, c, cursor, 2);
      seen.push(...page.items.map((r) => r.sopId));
      cursor = page.nextCursor ?? undefined;
      if (added++ < 3) await published(`Added during paging ${added}`);
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of before) expect(seen).toContain(id);
  });
});

describe("delete and evidence", () => {
  it("hides a deleted SOP but keeps its acknowledgements", async () => {
    const id = await published("Gone");
    await sops.acknowledge(employee, c, id, 1);
    await sops.deleteSop(admin, c, id);
    await status(sops.getSop(admin, c, id), 404);
    expect((await sops.listSops(admin, c)).map((s) => s.id)).not.toContain(id);
    expect(await sops.listAcknowledgements(admin, c, id)).toHaveLength(1);
    expect((await sops.listDeletedSops(admin, c)).map((s) => s.id)).toContain(id);
    const actions = (await listAudit(admin, c)).items.filter((e) => e.sop_id === id).map((e) => e.action);
    expect(actions).toEqual(["delete", "acknowledge", "publish", "create"]);
  });

  it("cannot alter evidence, as the app role or as the owner", async () => {
    const pg = await import("pg");
    const owner = new pg.default.Client({ connectionString: process.env.ADMIN_DATABASE_URL });
    await owner.connect();
    for (const table of ["audit_events", "acknowledgements", "sop_versions"]) {
      await expect(query(`DELETE FROM ${table}`)).rejects.toThrow(/permission denied/);
      await expect(owner.query(`DELETE FROM ${table}`)).rejects.toThrow(/append-only/);
    }
    await expect(owner.query("TRUNCATE audit_events")).rejects.toThrow(/append-only/);
    await owner.end();
  });
});

describe("search", () => {
  it("ranks title matches first and shows employees only published text", async () => {
    const inBody = await published("General rules", "Report any forklift damage.");
    const inTitle = await published("Forklift safety", "Wear a seat belt.");
    const draft = await sops.createSop(admin, c, { title: "Forklift draft", body: "x" });
    expect((await searchSops(employee, c, "forklift")).map((r) => r.id)).toEqual([inTitle, inBody]);
    expect((await searchSops(admin, c, "forklift")).map((r) => r.id)).toContain(draft.id);
  });
});

describe("attachments", () => {
  it("accepts only real PDFs up to 10 MB", async () => {
    await status(sops.uploadFile(admin, c, "a.pdf", Buffer.from("not a pdf")), 400);
    await status(sops.uploadFile(admin, c, "a.pdf", Buffer.from("%PDF-1.7 junk %%EOF")), 400);
    await status(sops.uploadFile(admin, c, "a.pdf", Buffer.alloc(10 * 1024 * 1024 + 1)), 413);
    await expect(sops.uploadFile(admin, c, "a.pdf", await pdf())).resolves.toMatchObject({ filename: "a.pdf" });
  });

  it("hides draft attachments from employees", async () => {
    const file = await sops.uploadFile(admin, c, "d.pdf", await pdf());
    await sops.createSop(admin, c, { title: "With file", body: "x", fileIds: [file.id] });
    await status(sops.getFile(employee, c, file.id), 404);
    await expect(sops.getFile(admin, c, file.id)).resolves.toBeTruthy();
  });
});
