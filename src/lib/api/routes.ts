import { z } from "zod";
import { login, logout, SESSION_COOKIE, SESSION_HOURS, type User } from "../auth";
import { query } from "../db";
import { AppError, invalid } from "../errors";
import { mailerFromEnv } from "../mailer";
import { MAX_PDF_BYTES } from "../pdf";
import { listAudit } from "../services/audit";
import { sendDueReminders } from "../services/reminders";
import { complianceReport } from "../services/report";
import { searchSops } from "../services/search";
import * as sops from "../services/sops";
import { openapi } from "./openapi";

export type Context = { req: Request; params: Record<string, string>; user: User; token: string };
export type Route = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string; // written exactly as in the OpenAPI document
  public?: boolean;
  handler: (ctx: Context) => Promise<unknown>;
};

const sopInput = z.object({
  title: z.string().max(200),
  body: z.string().max(200_000),
  changeNote: z.string().max(500).optional(),
  fileIds: z.array(z.uuid()).max(10).optional(),
});

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw invalid(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  }
  return parsed.data;
}

// Slows password guessing. Per process, which is enough for a single instance.
const attempts = new Map<string, { count: number; resetAt: number }>();
function throttle(key: string) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
  else if (++entry.count > 20) throw new AppError(429, "Too many sign-in attempts. Try again later.");
}

const cookie = (value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
  (process.env.APP_URL?.startsWith("https://") ? "; Secure" : "");

/** Rejects oversized bodies while they are still arriving, before they fill memory. */
async function readLimited(req: Request, limit: number): Promise<Buffer> {
  const tooBig = new AppError(413, "PDF is larger than 10 MB.");
  if (Number(req.headers.get("content-length") ?? 0) > limit) throw tooBig;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) throw tooBig;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const csvCell = (value: unknown) => {
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // stop spreadsheet formula injection
  return `"${text.replaceAll('"', '""')}"`;
};

const C = "/api/companies/{companyId}";
const S = `${C}/sops/{sopId}`;

export const routes: Route[] = [
  {
    method: "POST", path: "/api/auth/login", public: true,
    handler: async ({ req }) => {
      const input = await body(req, z.object({ email: z.string().max(200), password: z.string().max(200) }));
      throttle(input.email.toLowerCase());
      const token = await login(input.email, input.password);
      return Response.json({ ok: true }, { headers: { "set-cookie": cookie(token, SESSION_HOURS * 3600) } });
    },
  },
  {
    method: "POST", path: "/api/auth/logout",
    handler: async ({ token }) => {
      await logout(token);
      return Response.json({ ok: true }, { headers: { "set-cookie": cookie("", 0) } });
    },
  },
  { method: "GET", path: "/api/me", handler: async ({ user }) => user },
  {
    method: "GET", path: "/api/health", public: true,
    handler: async () => { await query("SELECT 1"); return { ok: true }; },
  },
  { method: "GET", path: "/api/openapi", public: true, handler: async () => openapi },
  {
    method: "GET", path: "/api/cron/reminders", public: true,
    handler: async ({ req }) => {
      const secret = process.env.CRON_SECRET;
      if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) throw new AppError(401, "Unauthorized.");
      return { sent: await sendDueReminders(mailerFromEnv()) };
    },
  },
  { method: "GET", path: `${C}/sops`, handler: async ({ user, params }) => sops.listSops(user, params.companyId) },
  {
    method: "POST", path: `${C}/sops`,
    handler: async ({ req, user, params }) =>
      Response.json(await sops.createSop(user, params.companyId, await body(req, sopInput)), { status: 201 }),
  },
  { method: "GET", path: `${C}/sops/deleted`, handler: async ({ user, params }) => sops.listDeletedSops(user, params.companyId) },
  { method: "GET", path: S, handler: async ({ user, params }) => sops.getSop(user, params.companyId, params.sopId) },
  {
    method: "PUT", path: S,
    handler: async ({ req, user, params }) => {
      const input = await body(req, sopInput.extend({ baseVersionNo: z.number().int().positive() }));
      return sops.editSop(user, params.companyId, params.sopId, input.baseVersionNo, input);
    },
  },
  {
    method: "DELETE", path: S,
    handler: async ({ user, params }) => { await sops.deleteSop(user, params.companyId, params.sopId); return { ok: true }; },
  },
  { method: "GET", path: `${S}/versions`, handler: async ({ user, params }) => sops.listVersions(user, params.companyId, params.sopId) },
  {
    method: "POST", path: `${S}/publish`,
    handler: async ({ req, user, params }) => sops.publishSop(user, params.companyId, params.sopId, await body(req,
      z.object({ versionNo: z.number().int().positive(), requiresAck: z.boolean(), reason: z.string().max(500).optional() }))),
  },
  {
    method: "POST", path: `${S}/archive`,
    handler: async ({ user, params }) => { await sops.archiveSop(user, params.companyId, params.sopId); return { ok: true }; },
  },
  {
    method: "POST", path: `${S}/acknowledge`,
    handler: async ({ req, user, params }) => {
      const { versionNo } = await body(req, z.object({ versionNo: z.number().int().positive() }));
      await sops.acknowledge(user, params.companyId, params.sopId, versionNo);
      return { ok: true };
    },
  },
  {
    method: "GET", path: `${S}/acknowledgements`,
    handler: async ({ req, user, params }) => {
      const rows = await sops.listAcknowledgements(user, params.companyId, params.sopId);
      if (new URL(req.url).searchParams.get("format") !== "csv") return rows;
      const columns = ["user_name", "user_email", "version_no", "acknowledged_at", "content_sha256"] as const;
      const csv = [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\r\n");
      return new Response(csv, {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="acknowledgements.csv"' },
      });
    },
  },
  {
    method: "GET", path: `${C}/search`,
    handler: async ({ req, user, params }) =>
      searchSops(user, params.companyId, (new URL(req.url).searchParams.get("q") ?? "").slice(0, 200)),
  },
  {
    method: "POST", path: `${C}/files`,
    handler: async ({ req, user, params }) => {
      const name = new URL(req.url).searchParams.get("filename") ?? "attachment.pdf";
      const bytes = await readLimited(req, MAX_PDF_BYTES);
      return Response.json(await sops.uploadFile(user, params.companyId, name, bytes), { status: 201 });
    },
  },
  {
    method: "GET", path: `${C}/files/{fileId}`,
    handler: async ({ user, params }) => {
      const file = await sops.getFile(user, params.companyId, params.fileId);
      return new Response(new Uint8Array(file.data), {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="${file.filename.replaceAll('"', "")}"`,
          "x-content-type-options": "nosniff",
          "cache-control": "private, no-store",
        },
      });
    },
  },
  {
    method: "GET", path: `${C}/report`,
    handler: async ({ req, user, params }) => {
      const search = new URL(req.url).searchParams;
      return complianceReport(user, params.companyId, search.get("cursor") ?? undefined, Number(search.get("limit") ?? 20));
    },
  },
  {
    method: "GET", path: `${C}/audit`,
    handler: async ({ req, user, params }) => {
      const before = Number(new URL(req.url).searchParams.get("before"));
      return listAudit(user, params.companyId, Number.isSafeInteger(before) && before > 0 ? before : undefined);
    },
  },
];
