import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/ui";
import { MENUS } from "@/lib/access";
import { listAccess } from "@/lib/admin-data";
import { AccessEditor } from "./access-editor";

export const metadata: Metadata = { title: "สิทธิ์เมนู" };

export default function AccessPage() {
  return (
    <>
      <PageHeader
        title="สิทธิ์เมนู"
        description="กำหนดว่าตำแหน่งหรือผู้ใช้คนไหนเข้าเมนูใดได้ ทำอะไรได้บ้าง การลบทำได้เฉพาะผู้ดูแลระบบ และผู้ดูแลระบบมีทุกสิทธิ์ ตำแหน่งมาจาก Provider ID ของผู้ใช้ที่เคยเข้าสู่ระบบ การเปลี่ยนแปลงมีผลทันที"
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Editor />
      </Suspense>
    </>
  );
}

async function Editor() {
  await connection();
  const data = await listAccess();
  return <AccessEditor data={data} menus={MENUS.map((m) => ({ key: m.key, label: m.label }))} />;
}
