import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, Card, Empty, PageHeader, btnPrimary, focusRing } from "@/components/ui/ui";
import { myRights } from "@/lib/access";
import { columnLabel, listRluItems } from "@/lib/admin-data";
import { describe } from "@/lib/opportunities/conditions";
import { previewSql } from "@/lib/opportunities/sources";
import { RluActiveSwitch } from "../item-controls";
import { Editable, IfAllowed } from "../menu-guard";

export const metadata: Metadata = { title: "RLU (แล็บ)" };

export default function RluPage() {
  return (
    <>
      <PageHeader
        title="RLU (แล็บ)"
        description="Rational Lab Use: แล็บที่แสดงในป้าย RLU ของ agent พร้อมผล 3 ครั้งล่าสุด ป้ายจะกะพริบเมื่อ visit ล่าสุดของผู้ป่วยเข้าเงื่อนไขของรายการใด"
        actions={
          <IfAllowed menu="rlu" action="add">
          <Link href="/admin/rlu/new" className={btnPrimary}>
            เพิ่มรายการ
          </Link>
          </IfAllowed>
        }
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <RluList />
      </Suspense>
    </>
  );
}

async function RluList() {
  await connection();
  const [rows, rights] = await Promise.all([listRluItems(), myRights()]);
  return (
    <Card>
      {rows.length === 0 ? (
        <Empty>ยังไม่มีรายการ</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.code} className={`flex items-start gap-4 px-4 py-3 ${r.isActive ? "" : "bg-surface-sunken/60 text-muted"}`}>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/admin/rlu/${encodeURIComponent(r.code)}`}
                  className={`rounded font-semibold text-foreground hover:text-accent-text hover:underline ${focusRing}`}
                >
                  {r.label}
                </Link>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-sm text-muted">
                  {r.code} · แล็บ {r.labCodes.join(", ")}
                  {!r.isActive && <Badge>ปิดอยู่</Badge>}
                </div>
                {r.message && <p className="mt-1 text-sm">{r.message}</p>}
                <ul className="mt-1 space-y-0.5 text-sm text-muted">
                  {r.conditions.length === 0 && <li>ไม่มีเงื่อนไข: ไม่เตือน แสดงเฉพาะผลแล็บ</li>}
                  {r.conditions.map((c, i) => (
                    <li key={i}>
                      {i > 0 && "และ "}
                      {describe(c, columnLabel(c))}
                    </li>
                  ))}
                </ul>
                {r.conditions.length > 0 && (
                  <details className="mt-1 text-sm text-muted">
                    <summary className="cursor-pointer">SQL</summary>
                    <pre className="mt-1 overflow-x-auto rounded-md bg-surface-sunken p-2 font-mono text-xs">{previewSql(r.conditions)}</pre>
                  </details>
                )}
              </div>
              <Editable editable={rights.rlu.edit}>
                <RluActiveSwitch code={r.code} label={r.label} isActive={r.isActive} />
              </Editable>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
