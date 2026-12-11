import Link from "next/link";
import { companyPage } from "@/lib/page";
import { searchSops } from "@/lib/services/search";
import { listSops } from "@/lib/services/sops";

export default async function SopList(props: {
  params: Promise<{ companyId: string }>; searchParams: Promise<{ q?: string }>;
}) {
  const { companyId } = await props.params;
  const q = ((await props.searchParams).q ?? "").slice(0, 200);
  const { user, admin } = await companyPage(companyId);
  const found = q.trim() ? await searchSops(user, companyId, q) : null;
  const all = found ? [] : await listSops(user, companyId);
  const href = (id: string) => `/c/${companyId}/sops/${id}`;

  return (
    <>
      <form className="row search-bar">
        <input type="search" name="q" defaultValue={q} placeholder="Search titles and content..." aria-label="Search" />
        <button>Search</button>
      </form>
      {found && <p className="muted">{found.length} result(s), best match first. <Link href={`/c/${companyId}`}>Clear</Link></p>}
      {found?.map((r) => (
        <div key={r.id} className="card">
          <Link href={href(r.id)}><strong>{r.title}</strong></Link>
          <div className="muted">{r.snippet}</div>
        </div>
      ))}
      {!found && all.length === 0 && <div className="card muted">No SOPs yet.</div>}
      {all.map((s) => (
        <div key={s.id} className="card row">
          <Link href={href(s.id)}><strong>{s.title}</strong></Link>
          <span className="spacer" />
          {admin && s.archived && <span className="badge">archived</span>}
          {admin && s.published_version_no === null && <span className="badge">draft</span>}
          {admin && s.published_version_no !== null && s.published_version_no !== s.version_no &&
            <span className="badge todo">unpublished changes</span>}
          {!admin && (s.acknowledged
            ? <span className="badge ok">acknowledged</span>
            : <span className="badge todo">needs your acknowledgement</span>)}
          <span className="muted">v{s.version_no}</span>
        </div>
      ))}
    </>
  );
}
