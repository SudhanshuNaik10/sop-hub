import { companyPage } from "@/lib/page";
import { listDeletedSops } from "@/lib/services/sops";

export default async function Deleted(props: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await props.params;
  const { user } = await companyPage(companyId, "admin");
  const items = await listDeletedSops(user, companyId);
  return (
    <>
      <h1>Deleted SOPs</h1>
      <p className="muted">Hidden from everyone. Acknowledgement records remain downloadable.</p>
      {items.length === 0 && <p>Nothing deleted.</p>}
      {items.map((s) => (
        <div key={s.id} className="card row">
          <span>{s.title}</span>
          <span className="muted">deleted {s.deleted_at.toISOString().slice(0, 10)}</span>
          <span className="spacer" />
          <a href={`/api/companies/${companyId}/sops/${s.id}/acknowledgements?format=csv`}>Download acknowledgements</a>
        </div>
      ))}
    </>
  );
}
