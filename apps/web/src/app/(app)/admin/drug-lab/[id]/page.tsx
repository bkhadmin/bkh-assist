import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, PageHeader } from "@/components/ui/ui";
import { activeDrugs, labOptions, listDrugLabItems } from "@/lib/admin-data";
import { DeleteDrugLabButton } from "../../item-controls";
import { DrugLabForm } from "../drug-lab-form";

export const metadata: Metadata = { title: "แก้ไขแล็บของยา" };

export default function DrugLabItemPage({ params }: PageProps<"/admin/drug-lab/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/admin/drug-lab/[id]">["params"] }) {
  await connection();
  const id = Number((await params).id);
  const [rows, labs, drugs] = await Promise.all([listDrugLabItems(), labOptions(), activeDrugs()]);
  const r = rows.find((x) => x.id === id);
  if (!r) notFound();

  return (
    <>
      <PageHeader
        back={{ href: "/admin/drug-lab", label: "แล็บของยา" }}
        title={r.drug}
        description={!r.isActive && <Badge>ปิดอยู่</Badge>}
        actions={<DeleteDrugLabButton id={r.id} drug={r.drug} />}
      />
      <DrugLabForm initial={r} labs={labs} drugs={drugs} />
    </>
  );
}
