const json = (schema: object) => ({ content: { "application/json": { schema } } });
const str = { type: "string" };
const int = { type: "integer", minimum: 1 };
const obj = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required });

const errors = {
  "400": { description: "Invalid input" },
  "401": { description: "Not signed in" },
  "403": { description: "Admin role required, or cross-site request" },
  "404": { description: "Not found, or belongs to another company" },
  "409": { description: "Version conflict" },
};

type Extra = { body?: object; query?: string[]; status?: string; open?: boolean };

function op(summary: string, path: string, extra: Extra = {}) {
  const pathParams = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
    name: m[1], in: "path", required: true, schema: { type: "string", format: "uuid" },
  }));
  return {
    summary,
    parameters: [...pathParams, ...(extra.query ?? []).map((name) => ({ name, in: "query", schema: str }))],
    ...(extra.body ? { requestBody: { required: true, ...json(extra.body) } } : {}),
    ...(extra.open ? { security: [] } : {}),
    responses: { [extra.status ?? "200"]: { description: "Success" }, ...errors },
  };
}

const sopBody = {
  title: str, body: str, changeNote: str,
  fileIds: { type: "array", items: { type: "string", format: "uuid" } },
};

const C = "/api/companies/{companyId}";
const S = `${C}/sops/{sopId}`;
const F = `${C}/files/{fileId}`;

export const openapi = {
  openapi: "3.1.0",
  info: { title: "SOP Hub API", version: "1.0.0" },
  components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "sop_session" } } },
  security: [{ session: [] }],
  paths: {
    "/api/auth/login": { post: op("Sign in", "", { open: true, body: obj({ email: str, password: str }) }) },
    "/api/auth/logout": { post: op("Sign out", "") },
    "/api/me": { get: op("Current user and company roles", "") },
    "/api/health": { get: op("Health check", "", { open: true }) },
    "/api/openapi": { get: op("This document", "", { open: true }) },
    "/api/cron/reminders": { get: op("Send due reminders (Bearer CRON_SECRET)", "", { open: true }) },
    [`${C}/sops`]: {
      get: op("List SOPs visible to the user", C),
      post: op("Create a draft SOP (admin)", C, { status: "201", body: obj(sopBody, ["title", "body"]) }),
    },
    [`${C}/sops/deleted`]: { get: op("Deleted SOPs, for evidence retrieval (admin)", C) },
    [S]: {
      get: op("Read one SOP", S),
      put: op("Save a new version (admin)", S, {
        body: obj({ ...sopBody, baseVersionNo: int }, ["title", "body", "baseVersionNo"]),
      }),
      delete: op("Hide an SOP, keeping its evidence (admin)", S),
    },
    [`${S}/versions`]: { get: op("Version history (admin)", S) },
    [`${S}/publish`]: {
      post: op("Publish the latest version (admin)", S, {
        body: obj({ versionNo: int, requiresAck: { type: "boolean" }, reason: str }, ["versionNo", "requiresAck"]),
      }),
    },
    [`${S}/archive`]: { post: op("Archive (admin)", S) },
    [`${S}/acknowledge`]: { post: op("Acknowledge the published version", S, { body: obj({ versionNo: int }) }) },
    [`${S}/acknowledgements`]: { get: op("Acknowledgement evidence; format=csv for export (admin)", S, { query: ["format"] }) },
    [`${C}/search`]: { get: op("Full-text search ranked by relevance", C, { query: ["q"] }) },
    [`${C}/files`]: {
      post: {
        ...op("Upload a PDF, max 10 MB (admin)", C, { status: "201", query: ["filename"] }),
        requestBody: { required: true, content: { "application/pdf": { schema: { type: "string", format: "binary" } } } },
      },
    },
    [F]: { get: op("Download an attachment", F) },
    [`${C}/report`]: { get: op("Compliance report, keyset paged (admin)", C, { query: ["cursor", "limit"] }) },
    [`${C}/audit`]: { get: op("Audit trail (admin)", C, { query: ["before"] }) },
  },
};
