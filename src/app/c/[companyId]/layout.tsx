import Link from "next/link";
import type { ReactNode } from "react";
import { LogoutButton } from "@/components/forms";
import { companyPage } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function CompanyLayout(props: { children: ReactNode; params: Promise<{ companyId: string }> }) {
  const { companyId } = await props.params;
  const { user, membership, admin } = await companyPage(companyId);
  const base = `/c/${companyId}`;
  return (
    <>
      <header className="top">
        <Link href="/">SOP Hub</Link>
        <span className="pill">{membership.companyName}</span>
        <span className="spacer" />
        <span className="pill">{user.name} · {membership.role}</span>
        <LogoutButton />
      </header>
      <main>
        <nav className="tabs">
          <Link href={base}>SOPs</Link>
          {admin && (
            <>
              <Link href={`${base}/new`}>New SOP</Link>
              <Link href={`${base}/report`}>Compliance</Link>
              <Link href={`${base}/audit`}>Audit trail</Link>
              <Link href={`${base}/deleted`}>Deleted</Link>
            </>
          )}
        </nav>
        {props.children}
      </main>
    </>
  );
}
