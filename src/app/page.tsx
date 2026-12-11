import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/forms";
import { currentUser } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await currentUser();
  if (user.memberships.length === 1) redirect(`/c/${user.memberships[0].companyId}`);
  return (
    <main>
      <div className="row"><h1>Your companies</h1><span className="spacer" /><LogoutButton /></div>
      {user.memberships.length === 0 && <p>You do not belong to any company. Ask an admin.</p>}
      {user.memberships.map((m) => (
        <div key={m.companyId} className="card">
          <Link href={`/c/${m.companyId}`}>{m.companyName}</Link> <span className="badge">{m.role}</span>
        </div>
      ))}
    </main>
  );
}
