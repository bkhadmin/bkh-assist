import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, PageHeader } from "@/components/ui/ui";
import { myRights } from "@/lib/access";
import { listRluItems, sourceOptions } from "@/lib/admin-data";
import { DeleteRluButton } from "../../item-controls";
import { Editable } from "../../menu-guard";
import { RluForm } from "../rlu-form";

export const metadata: Metadata = { title: "แก้ไขรายการ RLU" };

export default function RluItemPage({ params }: PageProps<"/admin/rlu/[code]">) {
  return (
    <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/admin/rlu/[code]">["params"] }) {
  await connection();
  const code = decodeURIComponent((await params).code);
  const [items, all] = await Promise.all([listRluItems(), myRights()]);
  const r = items.find((x) => x.code === code);
  const rights = all.rlu;
  if (!r) notFound();

  return (
    <>
      <PageHeader
        back={{ href: "/admin/rlu", label: "RLU (แล็บ)" }}
        title={r.label}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="font-mono">{r.code}</span>
            {!r.isActive && <Badge>ปิดอยู่</Badge>}
          </span>
        }
        actions={rights.delete && <DeleteRluButton code={r.code} label={r.label} />}
      />
      <Editable editable={rights.edit} note>
        <RluForm initial={r} sources={sourceOptions()} />
      </Editable>
    </>
  );
}
