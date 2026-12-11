import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handle, matchRoute } from "@/lib/api/handle";
import { openapi } from "@/lib/api/openapi";
import { routes } from "@/lib/api/routes";
import { closePool } from "@/lib/db";
import * as sops from "@/lib/services/sops";
import { company, pdf, person } from "./helpers";

let a: string, b: string, sopA: string, fileA: string;
let adminA: Awaited<ReturnType<typeof person>>, adminB: typeof adminA, employeeA: typeof adminA;

beforeAll(async () => {
  [a, b] = [await company(), await company()];
  adminA = await person([[a, "admin"]]);
  adminB = await person([[b, "admin"]]);
  employeeA = await person([[a, "employee"]]);
  fileA = (await sops.uploadFile(adminA, a, "x.pdf", await pdf())).id;
  sopA = (await sops.createSop(adminA, a, { title: "Secret", body: "Company A only", fileIds: [fileA] })).id;
  await sops.publishSop(adminA, a, sopA, { versionNo: 1, requiresAck: true });
});
afterAll(closePool);

const ids: Record<string, () => string> = { sopId: () => sopA, fileId: () => fileA };
const call = (token: string, method: string, path: string, body?: unknown) =>
  handle(new Request(`http://localhost${path}`, {
    method,
    headers: { cookie: `sop_session=${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));

// A valid body for each write, so a request is rejected for access and not for bad input.
const bodies: Record<string, unknown> = {
  "POST sops": { title: "t", body: "b" },
  "PUT {sopId}": { title: "t", body: "b", baseVersionNo: 1 },
  "POST publish": { versionNo: 1, requiresAck: true },
  "POST acknowledge": { versionNo: 1 },
};

describe("company isolation, every company route", () => {
  const scoped = routes.filter((r) => r.path.includes("{companyId}"));

  it.each(scoped.map((r) => [r.method, r.path] as const))("%s %s is closed to another company", async (method, path) => {
    const body = bodies[`${method} ${path.split("/").pop()}`];
    const url = (companyId: string) =>
      path.replace("{companyId}", companyId).replace(/\{(\w+)\}/g, (_, name) => ids[name]());

    // Company B's admin using company A's ids under company A: not a member.
    expect((await call(adminB.token, method, url(a), body)).status).toBe(404);

    // Company B's admin using company A's resource ids under their own company.
    if (/\{(sopId|fileId)\}/.test(path)) {
      expect((await call(adminB.token, method, url(b), body)).status).toBe(404);
    }
  });

  it("does not let an attachment from another company be linked", async () => {
    const res = await call(adminB.token, "POST", `/api/companies/${b}/sops`, { title: "t", body: "b", fileIds: [fileA] });
    expect(res.status).toBe(400);
  });

  it("left company A untouched", async () => {
    expect(await sops.getSop(adminA, a, sopA)).toMatchObject({ title: "Secret", version_no: 1, archived: false });
  });
});

describe("roles", () => {
  it("employees cannot write", async () => {
    const base = `/api/companies/${a}/sops`;
    expect((await call(employeeA.token, "POST", base, bodies["POST sops"])).status).toBe(403);
    expect((await call(employeeA.token, "PUT", `${base}/${sopA}`, bodies["PUT {sopId}"])).status).toBe(403);
    expect((await call(employeeA.token, "DELETE", `${base}/${sopA}`)).status).toBe(403);
  });

  it("employees see the published version, not the draft", async () => {
    const draft = await sops.createSop(adminA, a, { title: "Draft", body: "not yet" });
    expect((await call(employeeA.token, "GET", `/api/companies/${a}/sops/${draft.id}`)).status).toBe(404);
    await sops.editSop(adminA, a, sopA, 1, { title: "Secret", body: "unpublished change" });
    expect(await sops.getSop(employeeA, a, sopA)).toMatchObject({ version_no: 1, body: "Company A only" });
  });

  it("requires a session and blocks cross-site writes", async () => {
    expect((await call("nonsense", "GET", `/api/companies/${a}/sops`)).status).toBe(401);
    const forged = new Request(`http://localhost/api/companies/${a}/sops/${sopA}`, {
      method: "DELETE", headers: { cookie: `sop_session=${adminA.token}`, origin: "https://evil.example" },
    });
    expect((await handle(forged)).status).toBe(403);
  });
});

describe("OpenAPI", () => {
  it("documents every route, and nothing that does not exist", () => {
    const documented = Object.entries(openapi.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`));
    expect(documented.sort()).toEqual(routes.map((r) => `${r.method} ${r.path}`).sort());
  });

  it("prefers literal paths over parameters", () => {
    expect(matchRoute("GET", `/api/companies/${a}/sops/deleted`)?.route.path).toMatch(/deleted$/);
  });
});
