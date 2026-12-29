import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, Card, Empty, PageHeader } from "@/components/ui/ui";
import { listUsers } from "@/lib/admin-data";
import { UserAdminSwitch, UserApprovedSwitch } from "../../item-controls";

export const metadata: Metadata = { title: "ผู้ใช้" };

export default function UsersPage() {
  return (
    <>
      <PageHeader
        title="ผู้ใช้"
        description="คนที่เข้าสู่ระบบด้วย Provider ID ครั้งแรกจะขึ้นที่นี่และรออนุมัติ เปิดอนุมัติเพื่อให้เข้าใช้ได้ การเปลี่ยนแปลงมีผลเมื่อผู้ใช้เข้าสู่ระบบครั้งถัดไป"
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Users />
      </Suspense>
    </>
  );
}

async function Users() {
  await connection();
  const users = await listUsers();
  return (
    <Card>
      {users.length === 0 ? (
        <Empty>ยังไม่มีผู้ใช้ เมื่อมีคนเข้าสู่ระบบด้วย Provider ID จะขึ้นที่นี่</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                  {u.name}
                  {!u.approved && <Badge>รออนุมัติ</Badge>}
                </div>
                <p className="text-sm text-muted">{[u.jobPosition, ...u.orgs].filter(Boolean).join(" · ") || "ไม่มีข้อมูลตำแหน่ง"}</p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                อนุมัติ <UserApprovedSwitch id={u.id} name={u.name} approved={u.approved} />
              </label>
              <label className="flex items-center gap-2 text-sm">
                ผู้ดูแลระบบ <UserAdminSwitch id={u.id} name={u.name} admin={u.isAdmin} />
              </label>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
