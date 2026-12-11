import Link from "next/link";
import { Acknowledge, AdminActions } from "@/components/forms";
import { companyPage, guard } from "@/lib/page";
import { getSop } from "@/lib/services/sops";

export default async function SopView(props: { params: Promise<{ companyId: string; sopId: string }> }) {
  const { companyId, sopId } = await props.params;
  const { user, membership, admin } = await companyPage(companyId);
  const sop = await guard(() => getSop(user, companyId, sopId));
  const base = `/c/${companyId}/sops/${sopId}`;

  return (
    <>
      <h1>{sop.title}</h1>
      <p className="muted">
        Version {sop.version_no}
        {admin && (sop.published_version_no === null ? " · not published" : ` · published: v${sop.published_version_no}`)}
        {sop.archived && " · archived"}
      </p>
      {admin && (
        <p className="row">
          <Link className="button secondary" href={`${base}/edit`}>Edit</Link>
          <Link className="button secondary" href={`${base}/history`}>History</Link>
          <a className="button secondary" href={`/api/companies/${companyId}/sops/${sopId}/acknowledgements?format=csv`}>Download acknowledgements</a>
        </p>
      )}
      <article className="card content">{sop.body}</article>
      {sop.files.map((f) => (
        <p key={f.id}><a href={`/api/companies/${companyId}/files/${f.id}`}>{f.filename}</a> <span className="muted">({Math.ceil(f.size / 1024)} KB)</span></p>
      ))}
      {membership.role === "employee" && sop.published_version_no !== null && (
        sop.acknowledged
          ? <p className="badge ok">You have acknowledged this SOP</p>
          : <Acknowledge companyId={companyId} sopId={sopId} versionNo={sop.version_no} />
      )}
      {admin && (
        <AdminActions companyId={companyId} sopId={sopId} versionNo={sop.version_no}
          publishedVersionNo={sop.published_version_no} archived={sop.archived} />
      )}
    </>
  );
}
