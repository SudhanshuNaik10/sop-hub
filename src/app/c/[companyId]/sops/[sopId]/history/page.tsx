import { companyPage, guard } from "@/lib/page";
import { listVersions } from "@/lib/services/sops";

export default async function History(props: { params: Promise<{ companyId: string; sopId: string }> }) {
  const { companyId, sopId } = await props.params;
  const { user } = await companyPage(companyId, "admin");
  const versions = await guard(() => listVersions(user, companyId, sopId));
  return (
    <>
      <h1>Version history</h1>
      {versions.map((v) => (
        <details key={v.version_no} className="card">
          <summary>
            v{v.version_no}: {v.title} <span className="muted">by {v.author}, {v.created_at.toISOString().slice(0, 16).replace("T", " ")} UTC{v.change_note && ` · ${v.change_note}`}</span>
          </summary>
          <div className="content">{v.body}</div>
        </details>
      ))}
    </>
  );
}
