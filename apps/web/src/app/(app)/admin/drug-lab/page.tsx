import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, Card, Empty, PageHeader, btnPrimary, focusRing } from "@/components/ui/ui";
import { myRights } from "@/lib/access";
import { labOptions, listDrugLabItems } from "@/lib/admin-data";
import { DrugLabActiveSwitch } from "../item-controls";
import { Editable, IfAllowed } from "../menu-guard";

export const metadata: Metadata = { title: "แล็บของยา" };

export default function DrugLabPage() {
  return (
    <>
      <PageHeader
        title="แล็บของยา"
        description="ยาที่เภสัชกรต้องดูแล็บก่อนจ่าย เช่น metformin กับ eGFR เมื่อ visit ล่าสุดของผู้ป่วยมียานี้ (บันทึกแล้วหรือพิมพ์อยู่ในช่องสั่งยา) หรือเคยได้ยานี้ภายในช่วงประวัติที่ตั้งไว้ agent จะแสดงป้ายพร้อมกราฟผลแล็บล่าสุด"
        actions={
          <IfAllowed menu="drug-lab" action="add">
            <Link href="/admin/drug-lab/new" className={btnPrimary}>
              เพิ่มรายการ
            </Link>
          </IfAllowed>
        }
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <DrugLabList />
      </Suspense>
    </>
  );
}

async function DrugLabList() {
  await connection();
  // lab names are a nicety: the list still shows codes when HOSxP is unreachable
  const [rows, labs, rights] = await Promise.all([listDrugLabItems(), labOptions().catch(() => []), myRights()]);
  const labName = (code: string) => labs.find((l) => l.code === code)?.name ?? code;
  return (
    <Card>
      {rows.length === 0 ? (
        <Empty>ยังไม่มีรายการ</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className={`flex items-start gap-4 px-4 py-3 ${r.isActive ? "" : "bg-surface-sunken/60 text-muted"}`}>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/admin/drug-lab/${r.id}`}
                  className={`rounded font-semibold text-foreground hover:text-accent-text hover:underline ${focusRing}`}
                >
                  {r.drug}
                </Link>
                <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
                  แล็บ {r.labCodes.map(labName).join(", ")} · ผล {r.resultCount} ครั้งล่าสุด · {r.historyMonths ? `ประวัติยา ${r.historyMonths} เดือน` : "เฉพาะ visit ล่าสุด"}
                  {!r.isActive && <Badge>ปิดอยู่</Badge>}
                </div>
              </div>
              <Editable editable={rights["drug-lab"].edit}>
                <DrugLabActiveSwitch id={r.id} drug={r.drug} isActive={r.isActive} />
              </Editable>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
