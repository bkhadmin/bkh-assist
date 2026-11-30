import { useEffect, useState, type ReactNode } from "react";
import {
  REFILL_MAX_ROUNDS, REFILL_MIN_ROUNDS, daysBetween, daysShort, proposeDates, refillProblems, splitQty, weekdayOf,
  type RefillContext, type RefillPlan,
} from "@bkh/shared";
import type { RefillCommand } from "../shared/alert-state";
import { thaiDate } from "./dates";

const WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const dayLabel = (ymd: string) => `${WEEKDAYS[weekdayOf(ymd)]} ${thaiDate(ymd)}`;
const ROUNDS = Array.from({ length: REFILL_MAX_ROUNDS - REFILL_MIN_ROUNDS + 1 }, (_, i) => REFILL_MIN_ROUNDS + i);

const Notes = ({ tone, lines }: { tone: "red" | "amber"; lines: string[] }) =>
  lines.length === 0 ? null : (
    <ul className={`refill-notes ${tone}`} role={tone === "red" ? "alert" : undefined}>
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );

/** Drug name, usage text and the order's quantity: the pharmacist compares the daily amount with this text. */
const Drug = ({ name, usage, total, units }: { name: string; usage: string; total: number; units: string }) => (
  <span className="refill-drug">
    <b>{name}</b>
    <small>{usage || "ไม่มีวิธีใช้"}</small>
    <small>
      แพทย์สั่ง {total} {units}
    </small>
  </span>
);

type Run = (cmd: RefillCommand) => void;

/** Choose the appointment, rounds and drugs; dates and quantities are proposed and can be changed. */
function NewPlan({ ctx, busy, run }: { ctx: RefillContext; busy: boolean; run: Run }) {
  const { start, holidays, holidaysUntil, appointments } = ctx;
  // with several appointments the pharmacist must choose: a wrong one would give wrong dates
  const [apptId, setApptId] = useState<number | null>(appointments.length === 1 ? appointments[0].id : null);
  const [rounds, setRounds] = useState(REFILL_MIN_ROUNDS);
  const [editedDates, setEditedDates] = useState<string[] | null>(null);
  /** picked drugs: daily amount as typed */
  const [picked, setPicked] = useState<Record<string, string>>({});
  /** changed quantities of every round but the last, which always gets the rest */
  const [editedQty, setEditedQty] = useState<Record<string, number[]>>({});

  if (appointments.length === 0)
    return <p className="msg">ไม่พบนัดพบแพทย์ที่ลงใน visit นี้ ให้พยาบาลลงนัดใน HOSxP ก่อน แล้วกดโหลดใหม่</p>;

  const appt = appointments.find((a) => a.id === apptId);
  const proposed = appt ? proposeDates(start, appt.date, rounds, { holidays, clinicDays: appt.clinicDays }) : null;
  const dates = editedDates ?? proposed ?? [start, ...Array<string>(rounds - 1).fill("")];
  const datesOk = dates.every((d, i) => d && (i === 0 || d > dates[i - 1]));
  const resetQty = () => setEditedQty({});
  const reset = () => {
    setEditedDates(null);
    resetQty();
  };

  const items = ctx.items
    .filter((i) => i.id in picked)
    .map((i) => {
      const perDay = Number(picked[i.id]);
      const auto = datesOk && perDay > 0 ? splitQty(i.qty, perDay, dates) : dates.map(() => 0);
      const head = editedQty[i.id] ?? auto.slice(0, -1);
      return { ...i, total: i.qty, perDay, qty: [...head, i.qty - head.reduce((a, b) => a + b, 0)] };
    });
  const problems = appt ? refillProblems({ start, end: appt.date, dates, holidays, holidaysUntil, items }) : ["เลือกนัดพบแพทย์"];
  const warnings: string[] = [];
  if (appt) {
    if (!proposed && !editedDates) warnings.push(`หาวันนัดให้ครบ ${rounds} งวดไม่ได้ ลดจำนวนงวด หรือใส่วันเอง`);
    dates.forEach((d, i) => {
      if (i > 0 && d && !appt.clinicDays.includes(weekdayOf(d))) warnings.push(`งวดที่ ${i + 1} (${dayLabel(d)}) ไม่ใช่วันที่คลินิกนี้ออกตามปกติ`);
    });
    for (const it of items) {
      const short = it.perDay > 0 ? daysShort(it.total, it.perDay, start, appt.date) : 0;
      if (short > 0) warnings.push(`${it.name}: ยาทั้งหมดหมดก่อนวันนัดพบแพทย์ ${short} วัน`);
    }
  }

  const toggle = (id: string, suggested: number | null) => {
    const { [id]: was, ...others } = picked;
    setPicked(was === undefined ? { ...picked, [id]: suggested == null ? "" : String(suggested) } : others);
    setEditedQty(({ [id]: _drop, ...rest }) => rest);
  };
  const setPerDay = (id: string, text: string) => {
    setPicked({ ...picked, [id]: text });
    setEditedQty(({ [id]: _drop, ...rest }) => rest);
  };

  return (
    <form
      className="refill"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ctx.canSave || !appt || problems.length || busy) return;
        run({
          action: "create", vn: ctx.vn, staff: ctx.staff, appointmentId: appt.id, dates,
          items: items.map(({ id, perDay, qty }) => ({ id, perDay, qty })),
        });
      }}
    >
      <fieldset disabled={busy}>
        <div className="refill-choices">
          <div role="radiogroup" aria-label="นัดพบแพทย์ (งวดสุดท้ายใช้ถึงวันนี้)">
            <h2>นัดพบแพทย์</h2>
            {appointments.map((a) => (
              <label key={a.id} className={`point ${a.id === apptId ? "picked" : ""}`}>
                <input type="radio" name="appointment" checked={a.id === apptId} onChange={() => { setApptId(a.id); reset(); }} />
                <span>
                  <b>{dayLabel(a.date)}</b>
                  {a.time && ` ${a.time} น.`} · อีก {daysBetween(start, a.date)} วัน
                  <small>
                    {a.clinic} · ออก {a.clinicDays.map((d) => WEEKDAYS[d]).join(" ")}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <div role="radiogroup" aria-label="จำนวนงวด">
            <h2>จำนวนงวด</h2>
            <div className="refill-rounds">
              {ROUNDS.map((n) => (
                <label key={n} className={n === rounds ? "picked" : ""}>
                  <input type="radio" name="rounds" checked={n === rounds} onChange={() => { setRounds(n); reset(); }} />
                  {n}
                </label>
              ))}
            </div>
          </div>
        </div>

        <table className="refill-table">
          <thead>
            <tr>
              <th>เลือกยา</th>
              <th className="num">ใช้ต่อวัน</th>
              {dates.map((d, i) => (
                <th key={i}>
                  งวดที่ {i + 1}
                  {i === 0 ? (
                    <small>วันนี้ {dayLabel(start)}</small>
                  ) : (
                    <>
                      <input
                        type="date"
                        value={d}
                        min={start}
                        max={appt?.date}
                        disabled={!appt}
                        aria-label={`วันนัดงวดที่ ${i + 1}`}
                        onChange={(e) => { setEditedDates(dates.map((x, k) => (k === i ? e.target.value : x))); resetQty(); }}
                      />
                      <small>{d ? dayLabel(d) : "ยังไม่มีวัน"}</small>
                    </>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ctx.items.map((d) => {
              const it = items.find((x) => x.id === d.id);
              return (
                <tr key={d.id} className={it ? "picked" : ""}>
                  <td>
                    <label className="refill-pick">
                      <input type="checkbox" checked={Boolean(it)} onChange={() => toggle(d.id, d.perDay)} />
                      <Drug name={d.name} usage={d.usage} total={d.qty} units={d.units} />
                    </label>
                  </td>
                  <td className="num">
                    {it && (
                      <>
                        <input
                          type="number" min="0" step="any" value={picked[d.id]} placeholder="ใส่เอง"
                          aria-label={`${d.name} ใช้ต่อวัน`}
                          onChange={(e) => setPerDay(d.id, e.target.value)}
                        />
                        <small>{it.perDay > 0 ? `พอ ${Math.floor(it.total / it.perDay + 1e-9)} วัน` : "ดูจากฉลาก"}</small>
                      </>
                    )}
                  </td>
                  {dates.map((_, i) => (
                    <td key={i} className="num">
                      {it && i < dates.length - 1 && (
                        <input
                          type="number" min="1" step="1" value={it.qty[i] || ""}
                          aria-label={`${d.name} จำนวนงวดที่ ${i + 1}`}
                          onChange={(e) => setEditedQty({ ...editedQty, [d.id]: it.qty.slice(0, -1).map((q, k) => (k === i ? Number(e.target.value) : q)) })}
                        />
                      )}
                      {it && i === dates.length - 1 && <b className="value">{datesOk && it.perDay > 0 ? it.qty[i] : "–"}</b>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {ctx.items.length === 0 && <p className="msg">visit นี้ยังไม่มีรายการยาที่บันทึกใน HOSxP</p>}
        <Notes tone="amber" lines={ctx.canSave ? warnings : ["ดูตัวอย่างเท่านั้น ยังไม่เปิดให้บันทึกแผน ห้ามลดจำนวนยาของคนไข้จริงตามหน้านี้", ...warnings]} />
        {items.length > 0 && <Notes tone="red" lines={problems} />}
        <div className="actions">
          <span className="muted">ตรวจ "ใช้ต่อวัน" กับฉลากก่อนบันทึก · ผู้ทำรายการ {ctx.staff}</span>
          <button type="submit" className="primary" disabled={!ctx.canSave || busy || items.length === 0 || problems.length > 0}>
            {!ctx.canSave ? "ยังไม่เปิดให้บันทึก" : busy ? "กำลังบันทึก…" : "บันทึกแผน"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

/** A saved plan: change the quantities in HOSxP, have them checked here, then book the refills. */
function SavedPlan({ ctx, plan, busy, run }: { ctx: RefillContext; plan: RefillPlan; busy: boolean; run: Run }) {
  const [confirming, setConfirming] = useState<"cancel" | "book" | null>(null);
  const who = { vn: ctx.vn, staff: ctx.staff, planId: plan.id };
  const { status } = plan;
  const started = status === "booking" || status === "booked";
  const refills = plan.dates.slice(1);
  const db = started ? plan.bookedDb : ctx.bookingDb;
  const canBook = (status === "verified" || status === "booking") && ctx.bookingDb != null;
  const [tone, mark, text] =
    status === "booked" ? ["green", "✓", `ลงนัด refill ${refills.length} นัดใน HOSxP แล้ว`]
    : status === "booking" ? ["red", "!", "ยังไม่รู้ผลการลงนัด กดลงนัดอีกครั้ง ระบบจะตรวจก่อนและไม่เพิ่มนัดซ้ำ"]
    : status === "verified" ? ["green", "✓", `จำนวนยาใน HOSxP ตรงกับงวดที่ 1 แล้ว${canBook ? " ขั้นต่อไปคือลงนัด" : ""}`]
    : ["amber", "!", "แก้จำนวนยาใน HOSxP ให้เท่ากับงวดที่ 1 แล้วกดบันทึกใน HOSxP"];
  const act = (action: "verify" | "book" | "cancel") => {
    setConfirming(null);
    run({ action, ...who });
  };
  return (
    <div className="refill">
      <p className={`summary big ${tone}`}>
        <span className="dot">{mark}</span>
        {text}
      </p>
      <table className="refill-table">
        <thead>
          <tr>
            <th>ยา</th>
            <th className="num">ใช้ต่อวัน</th>
            {plan.dates.map((d, i) => (
              <th key={d} className={`num ${i === 0 ? "now" : ""}`}>
                งวดที่ {i + 1}
                <small>{dayLabel(d)}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.items.map((it) => (
            <tr key={it.id}>
              <td>
                <Drug name={it.name} usage={it.usage} total={it.total} units={it.units} />
              </td>
              <td className="num">{it.perDay}</td>
              {it.qty.map((q, i) => (
                <td key={i} className={`num ${i === 0 ? "now" : ""}`}>
                  <b className="value">{q}</b>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="refill-next">
        นัดพบแพทย์ {dayLabel(plan.end)} · บันทึกแผนโดย {plan.createdBy}
        {!started && (
          <>
            <br />
            <b>ระบบยังไม่ได้ลงนัด refill ใน HOSxP</b>
            {!ctx.bookingDb && " (ยังไม่เปิดใช้ส่วนนี้)"}
          </>
        )}
      </p>
      {db === "hosxp_train" && <Notes tone="amber" lines={[`ฐานทดสอบ ${db}: นัดจะไม่อยู่ในฐานจริง ห้ามใช้กับคนไข้จริง`]} />}
      <div className="actions">
        {confirming === "cancel" ? (
          <>
            <span className="muted">ต้องคืนจำนวนเดิมใน HOSxP และบันทึกก่อน จึงจะยกเลิกได้</span>
            <button type="button" className="plain" disabled={busy} onClick={() => setConfirming(null)}>ไม่ยกเลิก</button>
            <button type="button" className="plain danger" disabled={busy} onClick={() => act("cancel")}>ยืนยันยกเลิกแผน</button>
          </>
        ) : confirming === "book" ? (
          <>
            <span className="muted">
              ลงนัดในฐาน {ctx.bookingDb}: {refills.map(dayLabel).join(", ")} · ผู้ลงนัด {ctx.staff}
            </span>
            <button type="button" className="plain" disabled={busy} onClick={() => setConfirming(null)}>ยังไม่ลงนัด</button>
            <button type="button" className="primary" disabled={busy} onClick={() => act("book")}>
              ยืนยันลงนัด {refills.length} นัด
            </button>
          </>
        ) : (
          <>
            {!started && (
              <>
                <button type="button" className="plain danger" disabled={busy} onClick={() => setConfirming("cancel")}>ยกเลิกแผน</button>
                <button type="button" className={canBook ? "plain" : "primary"} disabled={busy} onClick={() => act("verify")}>
                  {busy ? "กำลังตรวจ…" : status === "verified" ? "ตรวจอีกครั้ง" : "ตรวจจำนวนใน HOSxP"}
                </button>
              </>
            )}
            {canBook && (
              <button type="button" className="primary" disabled={busy} onClick={() => setConfirming("book")}>
                {busy ? "กำลังทำงาน…" : status === "booking" ? "ลงนัดอีกครั้ง" : "ลงนัด refill"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Refill panel: loads the visit this PC has open in HOSxP; every action answers with its new state. */
export function Refill() {
  const [ctx, setCtx] = useState<RefillContext | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  /** a new form after each load: typed numbers may belong to another visit or older quantities */
  const [loads, setLoads] = useState(0);

  const run = async (cmd: RefillCommand | null) => {
    setBusy(true);
    setErrors([]);
    const r = await window.bkhLab.refill(cmd);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.messages);
      if (!cmd) setCtx(null); // a failed load must not leave an older visit on screen
      return;
    }
    setCtx(r.context);
    if (!cmd) setLoads((n) => n + 1);
  };
  useEffect(() => {
    void run(null);
  }, []);

  let body: ReactNode = null;
  if (ctx?.plan) body = <SavedPlan ctx={ctx} plan={ctx.plan} busy={busy} run={run} />;
  else if (ctx) body = <NewPlan key={loads} ctx={ctx} busy={busy} run={run} />;
  else if (busy) body = <p className="msg">กำลังโหลด…</p>;

  return (
    <>
      <Notes tone="red" lines={errors} />
      {body}
      {!busy && (
        <div className="refill-reload">
          <button type="button" className="plain" onClick={() => void run(null)}>โหลดข้อมูลจาก HOSxP ใหม่</button>
        </div>
      )}
    </>
  );
}
