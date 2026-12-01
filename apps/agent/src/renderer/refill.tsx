import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  REFILL_MAX_ROUNDS, REFILL_MIN_ROUNDS, daysBetween, daysShort, giveProblems, proposeDates, refillProblems, splitQty, weekdayOf,
  type RefillContext, type RefillDue, type RefillPlan,
} from "@bkh/shared";
import type { RefillCommand } from "../shared/alert-state";
import { WEEKDAYS, belowSuggestion, changedAfterSave, dayAfter, dayDifference, dayLabel, dueWarnings, pastText, usageChanged, visitLabel } from "./refill-text";

const ROUNDS = Array.from({ length: REFILL_MAX_ROUNDS - REFILL_MIN_ROUNDS + 1 }, (_, i) => REFILL_MIN_ROUNDS + i);

export const Notes = ({ tone, lines }: { tone: "red" | "amber"; lines: string[] }) =>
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

const TestDb = ({ db }: { db: string | null }) =>
  db === "hosxp_train" ? <Notes tone="amber" lines={[`ฐานทดสอบ ${db}: นัดจะไม่อยู่ในฐานจริง ห้ามใช้กับคนไข้จริง`]} /> : null;

type Run = (cmd: RefillCommand) => void;

const SAVE_HINT = "แล้วกดบันทึกใน HOSxP (กด \"เพิ่ม\" อย่างเดียวยังไม่บันทึก) รอสักครู่ แล้วกดโหลดข้อมูลจาก HOSxP ใหม่";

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
              const why = d.inPlan ? "อยู่ในแผน refill เดิมที่ยังจ่ายไม่ครบ" : !it && items.some((x) => x.name === d.name) ? "เลือกยาตัวเดียวกันจากอีกรายการแล้ว" : null;
              return (
                <tr key={d.id} className={it ? "picked" : ""}>
                  <td>
                    <label className={`refill-pick ${why ? "off" : ""}`}>
                      <input type="checkbox" checked={Boolean(it)} disabled={why !== null} onChange={() => toggle(d.id, d.perDay)} />
                      <span>
                        <Drug name={d.name} usage={d.usage} total={d.qty} units={d.units} />
                        {why && <small className="warn">{why}</small>}
                      </span>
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
  const started = status === "booking" || status === "booked" || status === "completed";
  const refills = plan.dates.slice(1);
  const db = started ? plan.bookedDb : ctx.bookingDb;
  const changed = ctx.changed.length > 0;
  const canBook = ((status === "verified" && !changed) || status === "booking") && ctx.bookingDb != null;
  const [tone, mark, text] =
    changed && status !== "booking" ? ["red", "!", "จำนวนยาใน HOSxP ไม่ตรงกับงวดที่ 1 ของแผน"]
    : status === "completed" ? ["green", "✓", "จ่ายยาครบตามที่แพทย์สั่งแล้ว"]
    : status === "booked" ? ["green", "✓", `ลงนัด refill ${refills.length} นัดใน HOSxP แล้ว`]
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
      {changed && (
        <Notes
          tone="red"
          lines={[
            ...ctx.changed,
            "ระบบยังคิดยอดคงเหลือจากจำนวนงวดที่ 1 ในแผน ถ้าไม่แก้ งวดต่อไปอาจจ่ายเกินหรือขาด",
            `แก้ใน HOSxP ให้เท่ากับงวดที่ 1 ${SAVE_HINT}`,
          ]}
        />
      )}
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
      <TestDb db={db} />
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

/** A refill of an earlier plan: shows what HOSxP has ordered now, and records it. The quantities are changed in HOSxP, not here. */
function Give({ ctx, due, busy, run }: { ctx: RefillContext; due: RefillDue; busy: boolean; run: Run }) {
  const { plan, round, saved, items, past } = due;
  const changed = items.some(changedAfterSave);
  // only a record that still matches HOSxP fills in the choice: an older choice must not apply to other numbers
  const kept = changed ? null : saved;
  const [choice, setChoice] = useState<"closed" | "owed" | null>(kept && (kept.nextDue ? "owed" : "closed"));
  const [pickup, setPickup] = useState(kept?.nextDue ?? "");
  const [confirming, setConfirming] = useState<"give" | "ungive" | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirming) actions.current?.scrollIntoView({ block: "nearest" }); // the named drugs push the buttons down
  }, [confirming]);

  const nextDue = choice === "owed" ? pickup : null;
  const problems = giveProblems({
    today: ctx.start, end: plan.end, nextDue, holidays: ctx.holidays, holidaysUntil: ctx.holidaysUntil,
    items: items.map((i) => ({ name: i.name, left: i.total - i.given, ordered: i.ordered, problem: i.problem })),
  });
  const below = choice === "closed" ? belowSuggestion(items) : [];
  const otherUsage = usageChanged(items);
  const [tone, mark] = changed ? ["red", "✕"] : saved?.nextDue ? ["amber", "!"] : ["green", "✓"];
  const difference = dayDifference(ctx.start, due.due);
  const who = { vn: ctx.vn, staff: ctx.staff, planId: plan.id };
  const choose = (next: "closed" | "owed") => {
    setChoice(next);
    setConfirming(null);
  };
  const record = () => {
    if (choice === null || problems.length > 0) return;
    if (below.length + otherUsage.length + past.length > 0 && confirming !== "give") return setConfirming("give");
    setConfirming(null);
    run({ action: "give", ...who, nextDue, past, items: items.map(({ id, ordered, usageNow }) => ({ id, ordered, usageNow })) });
  };

  return (
    <section className="refill refill-due" aria-label={`รับยา refill งวดที่ ${round} จาก ${plan.dates.length}`}>
      <h2>
        รับยา refill งวดที่ {round}/{plan.dates.length}
        {due.owed && <span className="tag-amber">ยาค้าง</span>}
        <small>
          {due.owed ? "นัดรับยาค้าง" : "วันนัด"} {dayLabel(due.due)} · นัดพบแพทย์ {dayLabel(plan.end)} · แผนวันที่ {dayLabel(plan.start)}
        </small>
      </h2>
      {saved && (
        <p className={`summary big ${tone}`} role={changed ? "alert" : undefined}>
          <span className="dot">{mark}</span>
          <span>
            {changed && "HOSxP เปลี่ยนหลังบันทึก เลือกผลการจ่ายใหม่แล้วกดบันทึกใหม่ตาม HOSxP หรือยกเลิกการบันทึก"}
            {changed && <br />}
            {changed ? "บันทึกไว้เดิม: " : "บันทึกแล้ว: "}
            {saved.nextDue ? `จ่ายบางส่วน มารับยาค้าง ${dayLabel(saved.nextDue)}` : "จ่ายครบงวดนี้"}
          </span>
        </p>
      )}
      {past.length > 0 && (
        <Notes
          tone="red"
          lines={[
            "จำนวนใน visit ก่อนหน้าไม่ตรงกับที่ระบบบันทึกไว้ ยอดคงเหลือและจำนวนที่แนะนำด้านล่างอาจผิด:",
            ...past.map(pastText),
            "ตรวจว่าคนไข้ได้รับยาไปจริงเท่าไร แล้วคำนวณจำนวนครั้งนี้ใหม่ก่อนสั่งใน HOSxP",
          ]}
        />
      )}
      {difference && <Notes tone="amber" lines={[`${difference} ตรวจจำนวนยาให้พอถึงนัดครั้งต่อไป`]} />}
      <TestDb db={plan.bookedDb} />
      <table className="refill-table">
        <thead>
          <tr>
            <th>ยา</th>
            <th className="num">จ่ายก่อนหน้า</th>
            <th className="num">คงเหลือ</th>
            <th className="num">แนะนำครั้งนี้</th>
            {saved && <th className="num">บันทึกไว้</th>}
            <th className="num now">สั่งใน HOSxP</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td>
                <Drug name={i.name} usage={i.usage} total={i.total} units={i.units} />
                {i.problem && <small className="bad">✕ {i.problem}</small>}
                {changedAfterSave(i) && (
                  <small className="bad">
                    ✕ HOSxP เปลี่ยนหลังบันทึก: บันทึกไว้ {i.recorded} ตอนนี้ {i.ordered} · กดบันทึกใหม่ตาม HOSxP
                  </small>
                )}
                {otherUsage.includes(i) && (
                  <>
                    <small className="warn">! วิธีใช้บนฉลากไม่ตรงกับแผน</small>
                    <small className="warn">ตามแผน: {i.usage || "ไม่มีวิธีใช้"}</small>
                    <small className="warn">ตอนนี้: {i.usageNow || "ไม่มีวิธีใช้"}</small>
                  </>
                )}
                {dueWarnings(i).map((w) => (
                  <small key={w} className="warn">! {w}</small>
                ))}
              </td>
              <td className="num">{i.given}</td>
              <td className="num">{i.total - i.given}</td>
              <td className="num">
                <b className="value">{i.suggested}</b>
              </td>
              {saved && <td className="num">{i.recorded ?? "–"}</td>}
              <td className="num now">
                <b className="value">{i.ordered}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="refill-next">
        ระบบบันทึกจำนวนในช่อง <b>สั่งใน HOSxP</b> ถ้าต้องแก้ ให้แก้ใบสั่งยาใน HOSxP กดบันทึก แล้วกด <b>โหลดข้อมูลจาก HOSxP ใหม่</b> ด้านบน
        <br />
        ถ้าเปลี่ยนยาหรือวิธีใช้ ต้องส่งกลับให้แพทย์ ถ้ารหัสวิธีใช้ไม่ตรงกับแผน ระบบจะไม่รับบันทึก
      </p>
      <fieldset disabled={busy}>
        <div className="refill-result" role="radiogroup" aria-label="ผลการจ่ายงวดนี้">
          <label className={`point ${choice === "closed" ? "picked" : ""}`}>
            <input type="radio" name={`give-${plan.id}`} checked={choice === "closed"} onChange={() => choose("closed")} />
            <span>
              <b>จ่ายครบงวดนี้</b>
              <small>ไม่มียาค้างของงวดนี้</small>
            </span>
          </label>
          <label className={`point ${choice === "owed" ? "picked" : ""}`}>
            <input type="radio" name={`give-${plan.id}`} checked={choice === "owed"} onChange={() => choose("owed")} />
            <span>
              <b>จ่ายบางส่วน มียาค้าง</b>
              <small>ส่วนที่ค้างเป็นของงวดเดิม ต้องเลือกวันมารับ</small>
            </span>
          </label>
          {choice === "owed" && (
            <label className="refill-pickup">
              วันที่มารับยาค้าง
              <input type="date" value={pickup} min={dayAfter(ctx.start)} max={plan.end} onChange={(e) => { setPickup(e.target.value); setConfirming(null); }} />
              <small>{pickup && dayLabel(pickup)}</small>
            </label>
          )}
        </div>
        <Notes tone="red" lines={problems} />
        {confirming === "give" && (
          <div role="alert">
            {past.length > 0 && (
              <Notes tone="red" lines={["ยืนยันได้เมื่อตรวจยอดยาที่คนไข้ได้รับจริงและจำนวนครั้งนี้แล้วเท่านั้น:", ...past.map(pastText)]} />
            )}
            {otherUsage.length > 0 && (
              <Notes
                tone="amber"
                lines={[
                  "ถ้าวิธีใช้เปลี่ยน ต้องส่งกลับให้แพทย์ก่อน ยืนยันได้เมื่อตรวจแล้วว่าวิธีใช้ยังตรงกับที่แพทย์สั่งเท่านั้น:",
                  ...otherUsage.map((i) => `${i.name}: ตามแผน "${i.usage}" ตอนนี้ "${i.usageNow}"`),
                ]}
              />
            )}
            {below.length > 0 && (
              <Notes
                tone="amber"
                lines={[
                  "ปิดงวดนี้ทั้งที่ยาเหล่านี้ยังไม่ถึงจำนวนที่แนะนำหรือไม่ได้สั่ง:",
                  ...below.map((i) => `${i.name}: ${i.ordered ? `สั่ง ${i.ordered} แนะนำ ${i.suggested}` : `ไม่ได้สั่ง (แนะนำ ${i.suggested})`}`),
                ]}
              />
            )}
          </div>
        )}
        <div className="actions" ref={actions}>
          {confirming === "ungive" ? (
            <>
              <span className="muted">ต้องลบยาของแผนนี้ออกจากใบสั่งยาใน HOSxP และกดบันทึกก่อน จึงจะยกเลิกได้</span>
              <button type="button" className="plain" onClick={() => setConfirming(null)}>ไม่ยกเลิก</button>
              <button type="button" className="plain danger" onClick={() => { setConfirming(null); run({ action: "ungive", ...who }); }}>
                ยืนยันยกเลิกการบันทึก
              </button>
            </>
          ) : confirming === "give" ? (
            <>
              <button type="button" className="plain" onClick={() => setConfirming(null)}>กลับไปแก้</button>
              <button type="button" className="primary" onClick={record}>
                ยืนยัน {choice === "closed" ? "จ่ายครบงวดนี้" : "จ่ายบางส่วน"}
              </button>
            </>
          ) : (
            <>
              <span className="muted">
                {choice === null && "เลือกก่อนว่าจ่ายครบหรือมียาค้าง · "}ผู้บันทึก {ctx.staff}
              </span>
              {saved && <button type="button" className="plain danger" onClick={() => setConfirming("ungive")}>ยกเลิกการบันทึก</button>}
              <button type="button" className="primary" disabled={choice === null || problems.length > 0} onClick={record}>
                {busy ? "กำลังทำงาน…" : saved ? "บันทึกใหม่ตาม HOSxP" : "บันทึกการจ่ายงวดนี้"}
              </button>
            </>
          )}
        </div>
      </fieldset>
    </section>
  );
}

/** What this visit gave earlier. A newer visit gave more since, so it can no longer be changed here. */
function Closed({ closed: { round, rounds, items } }: { closed: RefillContext["closed"][number] }) {
  const changed = items.some((i) => i.now !== i.recorded);
  return (
    <section className="refill" aria-label={`visit นี้จ่าย refill งวดที่ ${round} จาก ${rounds} แล้ว`}>
      <p className={`summary big ${changed ? "red" : "green"}`} role={changed ? "alert" : undefined}>
        <span className="dot">{changed ? "!" : "✓"}</span>
        visit นี้จ่าย refill งวดที่ {round}/{rounds} แล้ว
      </p>
      <Notes
        tone={changed ? "red" : "amber"}
        lines={[
          ...items.map((i) => `${i.name}: บันทึกไว้ ${i.recorded}${i.now === i.recorded ? " ตรงกับ HOSxP" : ` ตอนนี้ใน HOSxP เป็น ${i.now}`}`),
          "แก้หรือยกเลิกการบันทึกจาก visit นี้ไม่ได้ เพราะมีการจ่ายใน visit หลังจากนี้แล้ว",
          ...(changed ? [`ตรวจว่าคนไข้ได้รับยาไปจริงเท่าไร ถ้าได้ตามที่บันทึกไว้ ให้แก้ใน HOSxP ให้ตรง ${SAVE_HINT}`] : []),
        ]}
      />
    </section>
  );
}

/** Refill panel: loads the visit this PC has open in HOSxP; every action answers with its new state. */
export function Refill() {
  const [ctx, setCtx] = useState<RefillContext | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  /** new forms after each answer: what was typed or chosen may belong to another visit or older quantities */
  const [loads, setLoads] = useState(0);
  /** the visit the user compared with HOSxP, while other visits of the patient are still locked */
  const [confirmedVn, setConfirmedVn] = useState<string | null>(null);

  const run = async (cmd: RefillCommand | null) => {
    setBusy(true);
    setErrors([]);
    const r = await window.bkhLab.refill(cmd && { ...cmd, visitConfirmed: confirmedVn === cmd.vn });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.messages);
      if (!cmd) setCtx(null); // a failed load must not leave an older visit on screen
      return;
    }
    setCtx(r.context);
    setLoads((n) => n + 1);
  };
  useEffect(() => {
    void run(null);
  }, []);

  const asksVisit = ctx !== null && ctx.otherVisits.length > 0 && ctx.vn !== confirmedVn;
  let body: ReactNode = null;
  if (ctx && asksVisit) {
    body = (
      <div className="refill">
        <Notes
          tone="red"
          lines={[
            "เครื่องนี้ล็อกคนไข้นี้ไว้มากกว่า 1 visit ระบบเลือก visit ที่เปิดล่าสุด",
            `visit ที่เลือก: ${visitLabel(ctx.start, ctx.time)}`,
            ...ctx.otherVisits.map((v) => `visit อื่นที่ยังล็อกอยู่: ${visitLabel(v.date, v.time)}`),
            "เทียบวันที่และเวลากับ visit ที่เปิดใน HOSxP ก่อน ถ้าไม่ตรง ให้เปิด visit ที่ต้องการใน HOSxP อีกครั้ง แล้วโหลดใหม่",
          ]}
        />
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => setConfirmedVn(ctx.vn)}>
            ยืนยัน visit {visitLabel(ctx.start, ctx.time)}
          </button>
        </div>
      </div>
    );
  } else if (ctx) {
    const own = ctx.plan ? <SavedPlan ctx={ctx} plan={ctx.plan} busy={busy} run={run} /> : <NewPlan key={loads} ctx={ctx} busy={busy} run={run} />;
    body = (
      <>
        {ctx.due.map((d) => (
          <Give key={`${loads}-${d.plan.id}`} ctx={ctx} due={d} busy={busy} run={run} />
        ))}
        {ctx.closed.map((c) => (
          <Closed key={c.planId} closed={c} />
        ))}
        {ctx.due.length + ctx.closed.length > 0 && ctx.plan && <h2 className="refill-own">แผนใหม่ที่ทำใน visit นี้</h2>}
        {ctx.due.length + ctx.closed.length === 0 || ctx.plan ? own : (
          <details className="refill-more">
            <summary>แบ่งยารายการอื่นเป็นงวด</summary>
            {own}
          </details>
        )}
      </>
    );
  } else if (busy) body = <p className="msg">กำลังโหลด…</p>;
  const hasDue = !asksVisit && Boolean(ctx?.due.length);
  const reload = !busy && (
    <div className={`refill-reload ${hasDue ? "top" : ""}`}>
      <button type="button" className="plain" onClick={() => void run(null)}>โหลดข้อมูลจาก HOSxP ใหม่</button>
    </div>
  );

  return (
    <>
      <Notes tone="red" lines={errors} />
      {ctx && (
        <p className="refill-visit">
          visit <b>{visitLabel(ctx.start, ctx.time)}</b> · ผู้ใช้ HOSxP <b>{ctx.staff}</b>
        </p>
      )}
      {hasDue && reload}
      {body}
      {!hasDue && reload}
    </>
  );
}
