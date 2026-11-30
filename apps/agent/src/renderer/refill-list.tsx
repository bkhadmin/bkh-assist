import { useEffect, useState } from "react";
import { daysBetween, type RefillContactResult, type RefillList } from "@bkh/shared";
import type { RefillContactCommand } from "../shared/alert-state";
import { Notes } from "./refill";
import { dayLabel, groupRows, unbooked } from "./refill-text";

const REFRESH_MS = 10 * 60 * 1000;
const NOTE_MAX = 300;
const RESULTS: Record<RefillContactResult, string> = { reached: "ติดต่อได้", no_answer: "ติดต่อไม่ได้", other: "อื่นๆ" };
const RESULT_CODES = Object.keys(RESULTS) as RefillContactResult[];

type Row = RefillList["rows"][number];
type Draft = { result: RefillContactResult | null; note: string; errors: string[] };
const EMPTY: Draft = { result: null, note: "", errors: [] };

/** "30 พ.ย. 10:20"; the text itself when it is not a date */
const callTime = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

function CallForm({ row, draft, saving, onChange, onSave, onCancel }: {
  row: Row;
  draft: Draft;
  saving: number | null;
  onChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="due-call-form"
      aria-label={`บันทึกการโทร HN ${row.hn}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <fieldset disabled={saving !== null}>
        <div className="due-results" role="radiogroup" aria-label="ผลการโทร">
          {RESULT_CODES.map((r) => (
            <label key={r}>
              <input type="radio" name={`result-${row.planId}`} checked={draft.result === r} onChange={() => onChange({ result: r })} />
              {RESULTS[r]}
            </label>
          ))}
        </div>
        <label className="due-note">
          หมายเหตุ{draft.result === "other" ? " (ต้องใส่)" : " (ไม่บังคับ)"} <small>ห้ามใส่เบอร์โทรหรือข้อมูลส่วนตัว · ไม่เกิน {NOTE_MAX} ตัวอักษร</small>
          <textarea rows={2} maxLength={NOTE_MAX} value={draft.note} required={draft.result === "other"} onChange={(e) => onChange({ note: e.target.value })} />
        </label>
        <Notes tone="red" lines={draft.errors} />
        <div className="actions">
          <button type="button" className="plain" onClick={onCancel}>ไม่บันทึก</button>
          <button type="submit" className="primary" disabled={!draft.result || (draft.result === "other" && !draft.note.trim())}>
            {saving === row.planId ?"กำลังบันทึก…" : "บันทึกการโทร"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

/** The pharmacy's due list: refills to prepare or follow up, and the calls made about them. */
export function RefillDueList() {
  const [data, setData] = useState<{ list: RefillList; at: string } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  /** plan whose call is being saved */
  const [saving, setSaving] = useState<number | null>(null);
  /** open call forms by plan id, kept here: a refresh may move the row to another group */
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});

  const show = (list: RefillList) => {
    setData({ list, at: new Date().toTimeString().slice(0, 5) });
    setErrors([]);
  };
  const load = async () => {
    setLoading(true);
    const r = await window.bkhLab.refillList(null);
    setLoading(false);
    if (r.ok) show(r.list);
    else setErrors(r.messages); // the rows already loaded stay
  };
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const close = (planId: number) => setDrafts(({ [planId]: _closed, ...rest }) => rest);
  const change = (planId: number, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [planId]: { ...(d[planId] ?? EMPTY), ...patch } }));
  const save = async (cmd: RefillContactCommand) => {
    setSaving(cmd.planId);
    change(cmd.planId, { errors: [] });
    const r = await window.bkhLab.refillList(cmd);
    setSaving(null);
    if (!r.ok) return change(cmd.planId, { errors: r.messages });
    show(r.list);
    close(cmd.planId);
  };

  const row = (r: Row, today: string) => {
    const days = daysBetween(today, r.due);
    const draft = drafts[r.planId];
    return (
      <li key={r.planId}>
        <div className="due-main">
          <span>
            HN <b className="due-hn">{r.hn}</b>
          </span>
          <span>
            งวดที่ {r.round}/{r.rounds}
            {r.owed && <span className="tag-amber">ยาค้าง</span>}
          </span>
          <span>
            {unbooked(r.status) && "วันตามแผน "}
            <b>{dayLabel(r.due)}</b> <small>{days < 0 ? `เลยมา ${-days} วัน` : days === 0 ? "วันนี้" : `อีก ${days} วัน`}</small>
          </span>
          {unbooked(r.status) && <span className="tag-amber">{unbooked(r.status)}</span>}
          <button
            type="button" className="plain" aria-expanded={Boolean(draft)} aria-label={`บันทึกการโทร HN ${r.hn}`}
            disabled={saving !== null || Boolean(draft)}
            onClick={() => change(r.planId, {})}
          >
            บันทึกการโทร
          </button>
        </div>
        <p className="due-drugs">{r.items.map((i) => `${i.name} เหลือ ${i.left} ${i.units}`).join(" · ")}</p>
        <p className="due-last">
          {r.lastContact
            ? ["โทรล่าสุด " + callTime(r.lastContact.at), RESULTS[r.lastContact.result], r.lastContact.note, `โดย ${r.lastContact.by}`].filter(Boolean).join(" · ")
            : "ยังไม่เคยโทร"}
        </p>
        {draft && (
          <CallForm
            row={r} draft={draft} saving={saving}
            onChange={(patch) => change(r.planId, patch)}
            onCancel={() => close(r.planId)}
            onSave={() => draft.result && void save({ planId: r.planId, result: draft.result, note: draft.note.trim() })}
          />
        )}
      </li>
    );
  };

  const g = data && groupRows(data.list);
  const groups: [string, string, Row[]][] = g ? [
    ["red", "เลยกำหนด", g.overdue],
    ["amber", "วันนี้", g.today],
    ["", `ภายใน ${data.list.notifyDays} วัน`, g.upcoming],
    ["", "ยังไม่ได้ลงนัด", g.unbooked],
  ] : [];

  return (
    <>
      <Notes tone="red" lines={errors} />
      {!data && errors.length === 0 && <p className="msg">กำลังโหลด…</p>}
      {data?.list.rows.length === 0 && <p className="msg">ไม่มีนัด refill ที่ต้องติดตาม</p>}
      {groups.map(([tone, title, rows]) => rows.length > 0 && (
        <section key={title} className="due-group">
          <h2 className={tone}>
            {title} ({rows.length})
          </h2>
          <ul>{rows.map((r) => row(r, data!.list.today))}</ul>
        </section>
      ))}
      <div className="refill-reload">
        <button type="button" className="plain" disabled={loading} onClick={() => void load()}>{loading ? "กำลังโหลด…" : "โหลดข้อมูลใหม่"}</button>
        {data && <span className="muted"> {errors.length > 0 ? "ยังเป็นข้อมูลเดิมเมื่อ" : "ข้อมูลเมื่อ"} {data.at} น.</span>}
      </div>
    </>
  );
}
