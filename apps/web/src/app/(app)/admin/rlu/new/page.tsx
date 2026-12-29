import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/ui";
import { myRights } from "@/lib/access";
import { sourceOptions } from "@/lib/admin-data";
import { RluForm } from "../rlu-form";

export const metadata: Metadata = { title: "เพิ่มรายการ RLU" };

export default function NewRluPage() {
  return (
    <>
      <PageHeader back={{ href: "/admin/rlu", label: "RLU (แล็บ)" }} title="เพิ่มรายการ" />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Form />
      </Suspense>
    </>
  );
}

async function Form() {
  await connection();
  if (!(await myRights()).rlu.add) redirect("/admin/rlu");
  return <RluForm initial={null} sources={sourceOptions()} />;
}
