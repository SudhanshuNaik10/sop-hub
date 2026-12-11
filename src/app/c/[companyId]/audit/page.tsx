import Link from "next/link";
import { companyPage } from "@/lib/page";
import { listAudit } from "@/lib/services/audit";

export default async function Audit(props: {
  params: Promise<{ companyId: string }>; searchParams: Promise<{ before?: string }>;
}) {
  const { companyId } = await props.params;
  const before = Number((await props.searchParams).before);
  const { user } = await companyPage(companyId, "admin");
  const { items, nextBefore } = await listAudit(user, companyId, Number.isSafeInteger(before) && before > 0 ? before : undefined);
  return (
    <>
      <h1>Audit trail</h1>
      <table>
        <thead><tr><th>When (UTC)</th><th>Who</th><th>Action</th><th>Version</th></tr></thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id}>
              <td>{e.at.toISOString().slice(0, 19).replace("T", " ")}</td>
              <td>{e.actor}</td>
              <td>{e.action} <span className="muted">{e.sop_id.slice(0, 8)}</span></td>
              <td>v{e.version_no}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {nextBefore && <p><Link href={`/c/${companyId}/audit?before=${nextBefore}`}>Older</Link></p>}
    </>
  );
}
