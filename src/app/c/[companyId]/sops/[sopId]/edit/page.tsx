import { SopEditor } from "@/components/forms";
import { companyPage, guard } from "@/lib/page";
import { getSop } from "@/lib/services/sops";

export default async function EditSop(props: { params: Promise<{ companyId: string; sopId: string }> }) {
  const { companyId, sopId } = await props.params;
  const { user } = await companyPage(companyId, "admin");
  const sop = await guard(() => getSop(user, companyId, sopId));
  return (
    <>
      <h1>Edit (from version {sop.version_no})</h1>
      <SopEditor companyId={companyId}
        sop={{ id: sop.id, versionNo: sop.version_no, title: sop.title, body: sop.body, files: sop.files }} />
    </>
  );
}
