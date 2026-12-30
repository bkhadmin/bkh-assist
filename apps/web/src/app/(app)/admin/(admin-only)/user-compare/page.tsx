import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Card, Empty, Notice, PageHeader, btnPrimary, field } from "@/components/ui/ui";
import { hisQuery } from "@/lib/his";
import { compareVars, varGroup, type UserVar } from "@/lib/user-var-compare";

export const metadata: Metadata = { title: "เปรียบเทียบการตั้งค่า HOSxP" };

/** Active officers with a login. Never selects the password columns. Proven on bkhosxp 2026-12-30: 305 rows, 7 ms. */
const OFFICERS = `SELECT officer_login_name AS login, TRIM(officer_name) AS name
  FROM officer WHERE officer_active = 'Y' AND TRIM(officer_login_name) <> '' ORDER BY officer_name`;
/** One user's settings, oldest first. Proven on bkhosxp 2026-12-30: range on ix_loginname, up to ~1,800 rows per user. */
const VARS = "SELECT var_name, var_value FROM user_var WHERE loginname = ? ORDER BY user_var_id";

type Officer = { login: string; name: string | null };
type Search = { a?: string; b?: string; all?: string; q?: string };

export default function UserComparePage({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <>
      <PageHeader
        title="เปรียบเทียบการตั้งค่า HOSxP"
        description="เลือกผู้ใช้ 2 คน เทียบค่าที่ตั้งไว้ใน HOSxP (ตาราง user_var) ชื่อค่าเดียวกันอยู่แถวเดียวกัน · อ่านอย่างเดียว ไม่แก้อะไรใน HOSxP · ค่ารหัสผ่านและเบอร์โทรไม่แสดง"
      />
      <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
        <Compare searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Compare({ searchParams }: { searchParams: Promise<Search> }) {
  await connection();
  const sp = await searchParams;
  let officers: Officer[];
  try {
    officers = await hisQuery<Officer>(OFFICERS, []);
  } catch {
    return <Notice tone="danger">เชื่อมต่อฐาน HOSxP ไม่ได้</Notice>;
  }
  const label = (o: Officer) => `${o.name || o.login} (${o.login})`;
  // the box sends the picked label (or a typed login); only logins that exist in officer reach the user_var query
  const pick = (v?: string) => {
    const t = (v ?? "").trim();
    return t ? (officers.find((o) => label(o) === t) ?? officers.find((o) => o.login === t) ?? null) : null;
  };
  const a = pick(sp.a);
  const b = pick(sp.b);
  const all = sp.all === "1";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const unknown = [sp.a, sp.b].some((v, i) => (v ?? "").trim() && !(i ? b : a));

  return (
    <>
      <Card>
        <form method="get" className="flex flex-wrap items-end gap-3">
          {(["a", "b"] as const).map((k, i) => (
            <label key={k} className="grid w-80 gap-1 text-sm">
              <span className="text-muted">ผู้ใช้คนที่ {i + 1}</span>
              <input
                name={k} list="officers" required autoComplete="off" placeholder="พิมพ์ชื่อหรือ loginname…"
                defaultValue={(k === "a" ? a : b) ? label((k === "a" ? a : b)!) : (sp[k] ?? "")}
                className={field}
              />
            </label>
          ))}
          <datalist id="officers">
            {officers.map((o) => (
              <option key={o.login} value={label(o)} />
            ))}
          </datalist>
          <label className="grid gap-1 text-sm">
            <span className="text-muted">ค้นชื่อค่า</span>
            <input name="q" defaultValue={q} placeholder="เช่น DoctorWorkBench" className={`${field} w-56`} />
          </label>
          <label className="flex h-8 items-center gap-2 text-sm">
            <input type="checkbox" name="all" value="1" defaultChecked={all} />
            แสดงค่าที่เหมือนกันด้วย
          </label>
          <button className={btnPrimary}>เปรียบเทียบ</button>
        </form>
        {unknown && <p className="mt-2 text-sm text-warning">ไม่พบผู้ใช้ที่พิมพ์ (แสดงเฉพาะผู้ใช้ที่ active) เลือกจากรายการที่ขึ้นตอนพิมพ์</p>}
      </Card>
      {a && b && <Result a={a} b={b} all={all} q={q} label={label} />}
    </>
  );
}

async function Result({ a, b, all, q, label }: { a: Officer; b: Officer; all: boolean; q: string; label: (o: Officer) => string }) {
  let rows;
  try {
    const [va, vb] = await Promise.all([hisQuery<UserVar>(VARS, [a.login]), hisQuery<UserVar>(VARS, [b.login])]);
    rows = compareVars(va, vb);
  } catch {
    return <Notice tone="danger">อ่านการตั้งค่าจาก HOSxP ไม่ได้</Notice>;
  }
  const differ = rows.filter((r) => !r.same).length;
  const needle = q.toLowerCase();
  const shown = rows.filter((r) => (all || !r.same) && (!needle || r.name.toLowerCase().includes(needle)));
  const cell = (v: string | null) =>
    v === null ? <span className="text-muted">ไม่ได้ตั้ง</span> : v === "" ? <span className="text-muted">(ว่าง)</span> : <span className="break-all">{v}</span>;

  return (
    <Card title={`ต่างกัน ${differ} จาก ${rows.length} ค่า`} aside={<span className="text-sm text-muted">แสดง {shown.length} แถว</span>}>
      {shown.length === 0 ? (
        <Empty>{differ === 0 && !all ? "ตั้งค่าเหมือนกันทุกค่า" : "ไม่มีค่าที่ตรงกับการค้นหา"}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th scope="col" className="py-2 pr-3 pl-3 font-medium">ชื่อค่า</th>
                <th scope="col" className="py-2 pr-3 font-medium">{label(a)}</th>
                <th scope="col" className="py-2 font-medium">{label(b)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((r, i) => {
                const group = varGroup(r.name);
                const newGroup = i === 0 || varGroup(shown[i - 1].name) !== group;
                return [
                  newGroup && (
                    <tr key={`g-${group}`}>
                      <th colSpan={3} scope="colgroup" className="bg-surface-sunken px-3 py-1.5 text-left font-semibold">
                        {group || "ค่าทั่วไป"}
                      </th>
                    </tr>
                  ),
                  <tr key={r.name} className={r.same ? "" : "bg-warning-soft"}>
                    <td className="py-1.5 pr-3 pl-3 align-top font-mono text-xs break-all">{group ? r.name.slice(group.length + 1) : r.name}</td>
                    <td className="py-1.5 pr-3 align-top">{cell(r.a)}</td>
                    <td className="py-1.5 align-top">{cell(r.b)}</td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
