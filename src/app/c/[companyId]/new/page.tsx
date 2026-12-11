import { SopEditor } from "@/components/forms";
import { companyPage } from "@/lib/page";

export default async function NewSop(props: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await props.params;
  await companyPage(companyId, "admin");
  return (
    <>
      <h1>New SOP</h1>
      <SopEditor companyId={companyId} />
    </>
  );
}
