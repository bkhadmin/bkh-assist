"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Switch } from "@/components/ui/switch";
import { Notice, btnPrimary, field, focusRing } from "@/components/ui/ui";
import type { DrugLabRow, LabOption } from "@/lib/admin-data";
import { drugMatches, type DrugRow } from "@/lib/drug-lab/match";
import { saveDrugLabItem, type ActionResult } from "../actions";

const MAX_LABS = 10;

/** Create (initial = null) or edit a drug-lab item. The server re-validates the drug text, lab codes and count. */
export function DrugLabForm({ initial, labs, drugs }: { initial: DrugLabRow | null; labs: LabOption[]; drugs: DrugRow[] }) {
  const router = useRouter();
  const ids = { drug: useId(), drugList: useId(), drugHint: useId(), labFilter: useId(), count: useId(), history: useId() };
  const [drug, setDrug] = useState(initial?.drug ?? "");
  const [selected, setSelected] = useState<string[]>(initial?.labCodes ?? []);
  const [filter, setFilter] = useState("");
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const [state, setState] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();

  const generics = [...new Set(drugs.map((d) => d.generic_name?.trim() ?? "").filter(Boolean))].sort();
  const hits = drug.trim().length >= 2 ? drugs.filter((d) => drugMatches(drug, d)) : null;
  const lab = (code: string) => labs.find((l) => l.code === code);
  const f = filter.trim().toLowerCase();
  // inactive labs only when already picked, so an old item still shows what it has
  const shown = labs.filter((l) => (l.active || selected.includes(l.code)) && (!f || l.name.toLowerCase().includes(f) || l.code.startsWith(f)));
  const toggle = (code: string, on: boolean) => setSelected((s) => (on ? [...s, code] : s.filter((c) => c !== code)));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState(null);
    start(async () => {
      const res = await saveDrugLabItem({
        id: initial?.id ?? null,
        drug,
        labCodes: selected,
        resultCount: Number(form.get("result_count")),
        historyMonths: Number(form.get("history_months")),
        isActive,
      }).catch((): ActionResult => ({ ok: false, error: "บันทึกไม่สำเร็จ" }));
      if (res.ok && !initial) router.push("/admin/drug-lab");
      else setState(res);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <section className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-surface p-4 max-md:grid-cols-1">
        <div className="space-y-1">
          <label htmlFor={ids.drug} className="block text-sm font-medium">ชื่อยา</label>
          <input
            id={ids.drug}
            name="drug"
            required
            minLength={2}
            maxLength={100}
            list={ids.drugList}
            value={drug}
            onChange={(e) => setDrug(e.target.value)}
            aria-describedby={ids.drugHint}
            placeholder="เช่น metformin"
            className={field}
          />
          <datalist id={ids.drugList}>
            {generics.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
          <p id={ids.drugHint} aria-live="polite" className={`text-sm ${hits?.length === 0 ? "text-warning" : "text-muted"}`}>
            {hits == null
              ? "ชื่อสามัญหรือส่วนของชื่อยา ไม่สนตัวพิมพ์เล็กใหญ่ ใช้ได้กับทุกความแรง"
              : hits.length === 0
                ? "ไม่ตรงกับยาที่ใช้อยู่ใน HOSxP"
                : `ตรงกับยาที่ใช้อยู่ ${hits.length} รายการ: ${hits.slice(0, 3).map((d) => d.name.replace(/\s+/g, " ").trim()).join(", ")}${hits.length > 3 ? " …" : ""}`}
          </p>
        </div>
        <div className="space-y-1">
          <label htmlFor={ids.count} className="block text-sm font-medium">จำนวนผลล่าสุด (ครั้ง)</label>
          <input id={ids.count} name="result_count" type="number" required min={1} max={20} step={1} defaultValue={initial?.resultCount ?? 5} className={field} />
          <p className="text-sm text-muted">agent แสดงผลที่รายงานแล้วของแต่ละแล็บ 1–20 ครั้งล่าสุดเป็นกราฟ</p>
        </div>
        <div className="space-y-1">
          <label htmlFor={ids.history} className="block text-sm font-medium">ดูประวัติการได้ยาย้อนหลัง (เดือน)</label>
          <input id={ids.history} name="history_months" type="number" required min={0} max={120} step={1} defaultValue={initial?.historyMonths ?? 12} className={field} />
          <p className="text-sm text-muted">ขึ้นป้ายเมื่อเคยได้ยานี้ภายในช่วงนี้ แม้ visit นี้ยังไม่ได้สั่ง · 0 = ดูเฉพาะ visit ล่าสุดและช่องสั่งยา</p>
        </div>

        <fieldset className="col-span-full space-y-2">
          <legend className="text-sm font-medium">แล็บที่ต้องดู (เลือกได้ {MAX_LABS} รายการ)</legend>
          <ul className="flex min-h-8 flex-wrap gap-1.5" aria-label="แล็บที่เลือก">
            {selected.length === 0 && <li className="text-sm text-muted">ยังไม่ได้เลือก</li>}
            {selected.map((code) => (
              <li key={code} className="inline-flex items-center gap-1 rounded-full border border-accent-line bg-accent-soft py-0.5 pr-1 pl-2.5 text-sm text-accent-text">
                {lab(code)?.name ?? code}
                {lab(code)?.active === false && " (ปิดใช้ใน HOSxP)"}
                <button
                  type="button"
                  onClick={() => toggle(code, false)}
                  aria-label={`เอา ${lab(code)?.name ?? code} ออก`}
                  className={`inline-flex size-5 items-center justify-center rounded-full hover:bg-hover ${focusRing}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <label htmlFor={ids.labFilter} className="sr-only">ค้นหาแล็บ</label>
          <input
            id={ids.labFilter}
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            // Enter in the search box must not submit the form
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            placeholder="ค้นหาแล็บด้วยชื่อหรือรหัส เช่น eGFR"
            className={field}
          />
          <div className="max-h-64 overflow-y-auto rounded-md border border-line">
            {shown.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted">ไม่พบแล็บ</p>
            ) : (
              shown.map((l) => {
                const on = selected.includes(l.code);
                return (
                  <label key={l.code} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-hover has-disabled:cursor-not-allowed has-disabled:opacity-60">
                    <input type="checkbox" checked={on} disabled={!on && selected.length >= MAX_LABS} onChange={(e) => toggle(l.code, e.target.checked)} />
                    <span className="min-w-0 flex-1">{l.name}</span>
                    {l.unit && <span className="text-muted">{l.unit}</span>}
                    <span className="font-mono text-muted">{l.code}</span>
                  </label>
                );
              })
            )}
          </div>
        </fieldset>

        <label className="flex items-center gap-2.5 text-sm font-medium">
          <Switch checked={isActive} onChange={setIsActive} label="เปิดใช้รายการนี้" />
          เปิดใช้รายการนี้
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={btnPrimary} disabled={pending}>
          {pending ? "กำลังบันทึก…" : initial ? "บันทึก" : "สร้างรายการ"}
        </button>
        {state && (state.ok ? <Notice tone="success">บันทึกแล้ว</Notice> : <Notice tone="danger">{state.error}</Notice>)}
      </div>
    </form>
  );
}
