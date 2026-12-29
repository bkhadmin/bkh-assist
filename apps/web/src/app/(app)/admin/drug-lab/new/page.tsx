import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/ui";
import { myRights } from "@/lib/access";
import { activeDrugs, labOptions } from "@/lib/admin-data";
import { DrugLabForm } from "../drug-lab-form";

export const metadata: Metadata = { title: "เพิ่มแล็บของยา" };

export default function NewDrugLabPage() {
  return (
    <>
      <PageHeader back={{ href: "/admin/drug-lab", label: "แล็บของยา" }} title="เพิ่มรายการ" />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Form />
      </Suspense>
    </>
  );
}

async function Form() {
  await connection();
  if (!(await myRights())["drug-lab"].add) redirect("/admin/drug-lab");
  const [labs, drugs] = await Promise.all([labOptions(), activeDrugs()]);
  return <DrugLabForm initial={null} labs={labs} drugs={drugs} />;
}
