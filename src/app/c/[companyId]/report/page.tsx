import Link from "next/link";
import { companyPage, guard } from "@/lib/page";
import { complianceReport } from "@/lib/services/report";

export default async function Report(props: {
  params: Promise<{ companyId: string }>; searchParams: Promise<{ cursor?: string }>;
}) {
  const { companyId } = await props.params;
  const { cursor } = await props.searchParams;
  const { user } = await companyPage(companyId, "admin");
  const report = await guard(() => complianceReport(user, companyId, cursor));
  return (
    <>
      <h1>Compliance</h1>
      <p className="muted">Share of current employees who acknowledged the latest version that requires it.</p>
      <table>
        <thead><tr><th>SOP</th><th>Version</th><th>Acknowledged</th><th>%</th></tr></thead>
        <tbody>
          {report.items.map((r) => (
            <tr key={r.sopId}>
              <td><Link href={`/c/${companyId}/sops/${r.sopId}`}>{r.title}</Link></td>
              <td>v{r.versionNo}</td>
              <td>{r.acknowledged} / {r.eligible}</td>
              <td>
                <span className="progress">
                  <span className="progress-track">
                    <span className="progress-fill" style={{ width: `${Math.min(100, Math.max(0, r.percent))}%` }} />
                  </span>
                  <span>{r.percent}%</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="row">
        {cursor && <Link href={`/c/${companyId}/report`}>First page</Link>}
        {report.nextCursor && <Link href={`/c/${companyId}/report?cursor=${report.nextCursor}`}>Next page</Link>}
      </p>
    </>
  );
}
