import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireRole, SESSION_COOKIE, userForToken, type Role } from "./auth";
import { AppError } from "./errors";

export async function currentUser() {
  const user = await userForToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) redirect("/login");
  return user;
}

/** Turns service errors into Next.js pages, so pages share the API's access rules. */
export async function guard<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError && error.status < 500) notFound();
    throw error;
  }
}

export async function companyPage(companyId: string, needed: Role | "member" = "member") {
  const user = await currentUser();
  const membership = await guard(() => requireRole(user, companyId, needed));
  return { user, membership, admin: membership.role === "admin" };
}
