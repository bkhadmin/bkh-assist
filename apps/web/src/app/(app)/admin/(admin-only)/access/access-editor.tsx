"use client";

import { useState, useTransition } from "react";
import { Card, Empty, btn, field } from "@/components/ui/ui";
import type { AccessData, Cells } from "@/lib/admin-data";
import { clearUserAccess, setMenuAccess } from "../../actions";

type Menu = { key: string; label: string };
const NONE: Cells = { view: false, add: false, edit: false };
const ACTIONS = [
  ["view", "ดู"],
  ["add", "เพิ่ม"],
  ["edit", "แก้ไข"],
] as const;

/** Add or edit implies view; unticking view clears everything. */
function toggle(c: Cells, key: keyof Cells, on: boolean): Cells {
  if (key === "view") return on ? { ...c, view: true } : NONE;
  return { ...c, [key]: on, view: on || c.view };
}

/** The ดู/เพิ่ม/แก้ไข boxes of one menu. `inherited` (from the position) shows muted until changed. */
function MenuCells({ label, value, inherited, save }: { label: string; value: Cells; inherited?: boolean; save: (c: Cells) => Promise<boolean> }) {
  const [cells, setCells] = useState(value);
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  return (
    <td className={`px-2 py-2 align-top ${inherited ? "text-muted" : ""}`}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {ACTIONS.map(([key, text]) => (
          <label key={key} className="inline-flex cursor-pointer items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={cells[key]}
              disabled={pending}
              aria-label={`${label} ${text}`}
              className={inherited ? "opacity-50" : ""}
              onChange={(e) => {
                const next = toggle(cells, key, e.target.checked);
                const prev = cells;
                setCells(next);
                setError(false);
                start(async () => {
                  if (!(await save(next).catch(() => false))) {
                    setCells(prev);
                    setError(true);
                  }
                });
              }}
            />
            {text}
          </label>
        ))}
      </div>
      {inherited && <p className="text-xs">ตามตำแหน่ง</p>}
      {error && <p className="text-xs text-danger">บันทึกไม่สำเร็จ</p>}
    </td>
  );
}

function Head({ first, menus }: { first: string; menus: Menu[] }) {
  return (
    <thead>
      <tr className="border-b border-line text-left text-sm text-muted">
        <th className="px-3 py-2 font-medium">{first}</th>
        {menus.map((m) => (
          <th key={m.key} className="px-2 py-2 font-medium">
            {m.label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export function AccessEditor({ data, menus }: { data: AccessData; menus: Menu[] }) {
  const [shown, setShown] = useState<number[]>(() => data.users.filter((u) => Object.keys(u.own).length).map((u) => u.id));
  const [pick, setPick] = useState("");
  const [, start] = useTransition();
  const ok = (r: { ok: boolean }) => r.ok;
  const users = data.users.filter((u) => shown.includes(u.id));
  const addable = data.users.filter((u) => !shown.includes(u.id));

  return (
    <div className="space-y-6">
      <Card title="ตามตำแหน่ง">
        {data.positions.length === 0 ? (
          <Empty>ยังไม่มีตำแหน่ง ตำแหน่งจะขึ้นเมื่อมีผู้ใช้เข้าสู่ระบบด้วย Provider ID</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <Head first="ตำแหน่ง" menus={menus} />
              <tbody className="divide-y divide-line">
                {data.positions.map((p) => (
                  <tr key={p.position}>
                    <th scope="row" className="px-3 py-2 text-left align-top font-semibold">
                      {p.position}
                      <span className="block text-xs font-normal text-muted">{p.users} คน</span>
                    </th>
                    {menus.map((m) => (
                      <MenuCells
                        key={m.key}
                        label={`${p.position} ${m.label}`}
                        value={p.rights[m.key] ?? NONE}
                        save={(c) => setMenuAccess({ position: p.position, userId: null, menu: m.key, ...c }).then(ok)}
                      />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="รายบุคคล"
        aside={
          addable.length > 0 && (
            <span className="flex items-center gap-2">
              <select className={`${field} w-56`} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="เลือกผู้ใช้">
                <option value="">เลือกผู้ใช้…</option>
                {addable.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.positions.length ? ` (${u.positions.join(", ")})` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={btn}
                disabled={!pick}
                onClick={() => {
                  setShown((s) => [...s, Number(pick)]);
                  setPick("");
                }}
              >
                กำหนดสิทธิ์รายบุคคล
              </button>
            </span>
          )
        }
      >
        {users.length === 0 ? (
          <Empty>ยังไม่มีสิทธิ์รายบุคคล ทุกคนใช้สิทธิ์ตามตำแหน่ง</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <Head first="ผู้ใช้" menus={menus} />
              <tbody className="divide-y divide-line">
                {users.map((u) => (
                  <tr key={u.id}>
                    <th scope="row" className="px-3 py-2 text-left align-top font-semibold">
                      {u.name}
                      <span className="block text-xs font-normal text-muted">{u.positions.join(", ") || "ไม่มีตำแหน่ง"}</span>
                      <button
                        type="button"
                        className="mt-1 text-xs font-normal text-accent-text hover:underline"
                        onClick={() =>
                          start(async () => {
                            if ((await clearUserAccess(u.id).catch(() => ({ ok: false }))).ok) setShown((s) => s.filter((id) => id !== u.id));
                          })
                        }
                      >
                        คืนค่าตามตำแหน่ง
                      </button>
                    </th>
                    {menus.map((m) => (
                      <MenuCells
                        key={m.key}
                        label={`${u.name} ${m.label}`}
                        value={u.own[m.key] ?? u.fromPosition[m.key] ?? NONE}
                        inherited={!u.own[m.key]}
                        save={(c) => setMenuAccess({ position: null, userId: u.id, menu: m.key, ...c }).then(ok)}
                      />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
