import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Card, PageHeader } from "@/components/ui/ui";
import { assistQuery } from "@/lib/assist";
import { myRights } from "@/lib/access";
import { Editable } from "../menu-guard";
import { RefillSettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Refill (ยา)" };

export default function RefillPage() {
  return (
    <>
      <PageHeader
        title="Refill (ยา)"
        description="การแจ้งเตือนนัดรับยา refill ของห้องยา รายชื่อคนไข้แสดงเฉพาะใน agent ของเครื่องที่เปิดงานเภสัชกรรม"
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Settings />
      </Suspense>
    </>
  );
}

async function Settings() {
  await connection();
  const editable = (await myRights()).refill.edit;
  const [row] = await assistQuery<{ notify_days: number }>("SELECT notify_days FROM refill_settings");
  return (
    <Card title="แจ้งเตือนล่วงหน้า" className="max-w-xl">
      <Editable editable={editable}>
        <RefillSettingsForm notifyDays={row?.notify_days ?? 7} />
      </Editable>
    </Card>
  );
}
