import { SESSION_COOKIE, userForToken, type User } from "../auth";
import { AppError, notFound, unauthorized } from "../errors";
import { routes } from "./routes";

export function matchRoute(method: string, pathname: string) {
  const parts = pathname.split("/");
  // Literal segments win over parameters (/sops/deleted vs /sops/{sopId}).
  const found = routes.flatMap((route) => {
    const pattern = route.path.split("/");
    if (route.method !== method || pattern.length !== parts.length) return [];
    const params: Record<string, string> = {};
    let literals = 0;
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i].startsWith("{")) params[pattern[i].slice(1, -1)] = parts[i];
      else if (pattern[i] === parts[i]) literals++;
      else return [];
    }
    return [{ route, params, literals }];
  });
  return found.sort((a, b) => b.literals - a.literals)[0];
}

/** Blocks cross-site form posts: a browser always sends Origin on them. */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (new URL(origin).host !== host) throw new AppError(403, "Cross-site request blocked.");
}

export function tokenFrom(req: Request) {
  const match = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]*)`));
  return match?.[1];
}

export async function handle(req: Request): Promise<Response> {
  try {
    const match = matchRoute(req.method, new URL(req.url).pathname);
    if (!match) throw notFound();
    if (req.method !== "GET") assertSameOrigin(req);
    const token = tokenFrom(req);
    let user = null as User | null;
    if (!match.route.public) {
      user = await userForToken(token);
      if (!user) throw unauthorized();
    }
    const result = await match.route.handler({ req, params: match.params, user: user!, token: token ?? "" });
    return result instanceof Response ? result : Response.json(result ?? null);
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
