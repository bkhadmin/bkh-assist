import "server-only";
import { randomUUID } from "node:crypto";
import {
  clinicDaysFrom, refillProblems, suggestPerDay,
  type RefillContext, type RefillPlan, type RefillRequest,
} from "@bkh/shared";
import { assistExecute, assistQuery, assistTransaction } from "@/lib/assist";
import { CommitUnknown, RefillError, bookAll, findBooked, type Booking } from "./booking";
import { closedOf, dueOf, give, ungive, type Visit } from "./give";
import { newestLock, usageText, type OrderLine } from "./give-rules";
import { his, type Query } from "./his-reader";
import { bookingDb, withHisWriter } from "./his-writer";
import { assertInNoOtherPlan, lockPatient, planChanged, readPlans, type PlanItem, type StoredPlan } from "./plans";
import { APPOINTMENTS, CLINIC_DAYS, DRUG_LINES, DRUG_QTY, HOLIDAYS, HOLIDAYS_UNTIL, OPEN_VISIT, OPEN_VISITS, ORDER_DOCTORS } from "./sql";

/**
 * Off until our system can book the refill appointments and order the next rounds: a patient whose quantity was cut
 * without them would not get the rest. Turning it on needs only a web deploy (the agent follows `canSave`).
 */
const SAVE_ENABLED: boolean = false;

type Line = OrderLine & { id: string; icode: string; item: RefillContext["items"][number] };
type Loaded = { context: RefillContext; lines: Line[]; visit: Visit };

type Lock = { vn: string; staff: string | null; start: string; online: number | string };

const visitNotOpen = () =>
  new RefillError(409, "visit_not_open", ["ไม่พบว่าเครื่องนี้เปิด visit ของคนไข้นี้อยู่ใน HOSxP", "เปิดหน้าจ่ายยาของคนไข้ค้างไว้ รอสักครู่ แล้วลองใหม่"]);

function withStaff(v: Lock) {
  if (!v.staff || Number(v.online) !== 1)
    throw new RefillError(409, "staff_unknown", ["ยืนยันผู้ใช้ HOSxP ของเครื่องนี้ไม่ได้ กรุณาออกจาก HOSxP แล้วเข้าใหม่"]);
  return { vn: String(v.vn), staff: v.staff, start: v.start };
}

/** The visit this PC opened last. HOSxP can leave locks of earlier visits behind, so there may be others. */
async function openVisit(machine: string, hn: string) {
  const locks = await his<Lock & { time: string | null; lockedAt: string | null }>(OPEN_VISITS, [machine, hn]);
  if (locks.length === 0) throw visitNotOpen();
  const v = newestLock(locks);
  if (!v)
    throw new RefillError(409, "many_visits", [
      "เครื่องนี้เปิดคนไข้นี้ไว้มากกว่า 1 visit และบอกไม่ได้ว่าเปิด visit ไหนล่าสุด",
      "ปิดหน้าจอ visit แล้วเปิด visit ที่ต้องการใหม่ ถ้ายังไม่ได้ ให้ออกจาก HOSxP แล้วเข้าใหม่",
    ]);
  const otherVisits = locks.filter((l) => l !== v).map((l) => ({ date: l.start, time: l.time }));
  return { ...withStaff(v), time: v.time, otherVisits };
}

async function drugLines(vn: string): Promise<Line[]> {
  const rows = await his<{
    id: string; icode: string; qty: number | string; dispenseQty: number | string | null;
    name: string; strength: string | null; units: string | null;
    usageCode: string | null; spUse: string | null; howto: string | null;
    dose: number | string | null; frequency: string | null; doctor: string | null;
  }>(DRUG_LINES, [vn]);
  return rows.map((r) => {
    const usage = usageText(r.howto);
    const qty = Number(r.qty);
    // a special usage (sp_use) replaces the usage code, so the code's dose would be wrong
    const perDay = r.spUse ? null : suggestPerDay({ units: r.units, usage, dose: r.dose == null ? null : Number(r.dose), frequency: r.frequency });
    return {
      id: r.id,
      icode: String(r.icode),
      usageCode: r.usageCode || null,
      spUse: r.spUse,
      usage,
      qty,
      dispenseQty: r.dispenseQty == null ? null : Number(r.dispenseQty),
      doctor: r.doctor,
      item: { id: r.id, name: [r.name, r.strength].filter(Boolean).join(" "), units: r.units ?? "", usage, qty, perDay, inPlan: false },
    };
  });
}

/** The visit's own plan, the patient's unfinished plans, and the plans this visit completed. */
const plansFor = (hn: string, vn: string) =>
  readPlans(
    assistQuery,
    `p.status <> 'cancelled' AND (p.vn = $2 OR (p.hn = $1 AND (p.status <> 'completed'
       OR EXISTS (SELECT 1 FROM refill_gives g WHERE g.plan_id = p.id AND g.vn = $2))))`,
    [hn, vn],
  );

/** Adds what our DB knows to what HOSxP showed. Used again after an action, without reading HOSxP again. */
function withPlans(context: RefillContext, lines: Line[], visit: Visit, plans: StoredPlan[]): RefillContext {
  const others = plans.filter((p) => p.vn !== visit.vn);
  const own = plans.find((p) => p.vn === visit.vn)?.plan ?? null;
  const taken = new Set(others.filter((p) => p.plan.status !== "completed").flatMap((p) => p.drugs.map((d) => d.icode)));
  return {
    ...context,
    items: lines.map((l) => ({ ...l.item, inPlan: taken.has(l.icode) })),
    plan: own,
    // a draft is still waiting for this change
    changed: own && own.status !== "draft" ? qtyDiffs(own, lines, (i) => i.qty[0], { removedIsFine: false }) : [],
    due: others.flatMap((p) => dueOf(p, visit) ?? []),
    closed: others.flatMap((p) => closedOf(p, visit) ?? []),
  };
}

async function load(machine: string, hn: string): Promise<Loaded> {
  const visit = await openVisit(machine, hn);
  const [lines, booked, [until], plans] = await Promise.all([
    drugLines(visit.vn),
    his<{ id: number | string; date: string; time: string | null; clinicCode: string; clinic: string | null; doctor: string | null }>(
      APPOINTMENTS,
      [visit.vn, visit.start],
    ),
    his<{ date: string | null }>(HOLIDAYS_UNTIL, []),
    plansFor(hn, visit.vn),
  ]);
  const order: Visit = { vn: visit.vn, start: visit.start, lines, doctors: new Map(), past: new Map() };
  const open = plans.filter((p) => dueOf(p, order));
  const due = open.flatMap((p) => dueOf(p, order) ?? []);
  const pastVns = [...new Set(open.flatMap((p) => [p.vn, ...p.gives.map((g) => g.vn)]))].filter((vn) => vn !== visit.vn);
  const last = [...booked.map((a) => a.date), ...due.map((d) => d.plan.end)].sort().at(-1);
  // the limit only keeps the query small: an unknown doctor gives no warning
  const orders = due.flatMap((d) => d.items.filter((i) => i.ordered > 0).map((i) => i.id)).slice(0, 100);
  const [holidays, doctors, past, appointments] = await Promise.all([
    last ? his<{ date: string }>(HOLIDAYS, [visit.start, last]) : [],
    orders.length ? his<{ id: string; doctor: string | null }>(ORDER_DOCTORS(orders.length), orders) : [],
    Promise.all(pastVns.map(async (vn) => ({ vn, lines: await drugLines(vn) }))),
    Promise.all(
      booked.map(async (a) => {
        const days = await his<{ dow: number | string; total: number | string; byDoctor: number | string | null }>(
          CLINIC_DAYS,
          [a.doctor ?? "", a.clinicCode, visit.start, visit.start],
        );
        const rows = days.map((d) => ({ weekday: Number(d.dow), total: Number(d.total), byDoctor: Number(d.byDoctor ?? 0) }));
        return { id: Number(a.id), date: a.date, time: a.time, clinic: a.clinic ?? a.clinicCode, clinicDays: clinicDaysFrom(rows, a.date) };
      }),
    ),
  ]);
  for (const d of doctors) if (d.doctor) order.doctors.set(d.id, d.doctor);
  for (const p of past) order.past.set(p.vn, p.lines);
  const context: RefillContext = {
    hn,
    ...visit,
    items: lines.map((l) => l.item),
    appointments,
    holidays: holidays.map((h) => h.date),
    holidaysUntil: until?.date ?? null,
    canSave: SAVE_ENABLED,
    bookingDb: bookingDb(),
    plan: null,
    changed: [],
    due: [],
    closed: [],
  };
  return { context: withPlans(context, lines, order, plans), lines, visit: order };
}

export async function refillContext(machine: string, hn: string): Promise<RefillContext> {
  return (await load(machine, hn)).context;
}

async function create(req: Extract<RefillRequest, { action: "create" }>, { context, lines }: Loaded, machineId: number) {
  const exists = () => new RefillError(409, "plan_exists", ["visit นี้มีแผน refill แล้ว กรุณาโหลดข้อมูลใหม่"]);
  if (!SAVE_ENABLED) throw new RefillError(403, "save_disabled", ["ยังไม่เปิดให้บันทึกแผน refill ตอนนี้ดูตัวอย่างได้อย่างเดียว"]);
  if (context.plan) throw exists();
  const appointment = context.appointments.find((a) => a.id === req.appointmentId);
  if (!appointment) throw new RefillError(422, "appointment_changed", ["ไม่พบนัดที่เลือกใน HOSxP แล้ว กรุณาโหลดข้อมูลใหม่"]);
  // the totals are HOSxP's quantities right now, never numbers sent by the agent
  const items = req.items.flatMap(({ id, perDay, qty }) => {
    const line = lines.find((l) => l.id === id);
    return line ? [{ line, name: line.item.name, total: line.qty, perDay, qty }] : [];
  });
  if (items.length !== req.items.length || new Set(req.items.map((i) => i.id)).size !== req.items.length)
    throw new RefillError(422, "drugs_changed", ["รายการยาใน HOSxP เปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่"]);
  const twice = new Set(items.filter((i, at) => items.findIndex((x) => x.line.icode === i.line.icode) !== at).map((i) => i.name));
  if (twice.size)
    throw new RefillError(422, "duplicate_drug", [...twice].map((name) => `${name}: เลือกซ้ำ ในแผนเดียวกันเลือกยาแต่ละตัวได้รายการเดียว`));
  const { start, holidays, holidaysUntil } = context;
  const problems = refillProblems({ start, end: appointment.date, dates: req.dates, holidays, holidaysUntil, items });
  if (problems.length) throw new RefillError(422, "invalid_plan", problems);

  try {
    await assistTransaction(async (db) => {
      const query: Query = async (sql, params) => (await db.query(sql, params)).rows;
      await lockPatient(query, context.hn);
      await assertInNoOtherPlan(query, context.hn, context.vn, items.map((i) => ({ icode: i.line.icode, name: i.name })));
      const plan = await db.query<{ id: string }>(
        `INSERT INTO refill_plans (vn, hn, start_date, end_date, appointment_id, machine_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [context.vn, context.hn, start, appointment.date, appointment.id, machineId, context.staff],
      );
      const planId = plan.rows[0].id;
      for (const [i, due] of req.dates.entries())
        await db.query("INSERT INTO refill_rounds (plan_id, round_no, due_date) VALUES ($1, $2, $3)", [planId, i + 1, due]);
      for (const { line, name, total, perDay, qty } of items) {
        const item = await db.query<{ id: string }>(
          `INSERT INTO refill_plan_items
             (plan_id, order_guid, icode, drug_name, units, usage_text, usage_code, per_day, total_qty)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [planId, line.id, line.icode, name, line.item.units, line.item.usage, line.usageCode, perDay, total],
        );
        for (const [i, q] of qty.entries())
          await db.query("INSERT INTO refill_round_items (item_id, plan_id, round_no, qty) VALUES ($1, $2, $3, $4)", [
            item.rows[0].id, planId, i + 1, q,
          ]);
      }
    });
  } catch (err) {
    // two PCs saved the same visit at once (refill_plans_open_vn_idx)
    throw (err as { code?: string }).code === "23505" ? exists() : err;
  }
}

/** Drugs whose quantity in HOSxP (the order line, or its dispensing row) is not `want`, as Thai messages. */
function qtyDiffs(plan: RefillPlan, lines: Pick<Line, "id" | "qty" | "dispenseQty">[], want: (i: PlanItem) => number, opts: { removedIsFine: boolean }): string[] {
  return plan.items.flatMap((i) => {
    const line = lines.find((l) => l.id === i.id);
    if (!line) return opts.removedIsFine ? [] : [`${i.name}: ไม่พบรายการนี้ใน HOSxP แล้ว`];
    const wrong = [line.qty, line.dispenseQty ?? line.qty].find((q) => q !== want(i));
    return wrong === undefined ? [] : [`${i.name}: ใน HOSxP เป็น ${wrong} ต้องเป็น ${want(i)}`];
  });
}

/** Once booking has started, the plan and HOSxP's appointments must not drift apart. */
function assertNotBooked(plan: RefillPlan) {
  if (plan.status === "booking")
    throw new RefillError(409, "booking_started", ["การลงนัดของแผนนี้ยังไม่จบ กดลงนัดอีกครั้งก่อน (ระบบจะไม่เพิ่มนัดซ้ำ)"]);
  if (plan.status === "booked" || plan.status === "completed")
    throw new RefillError(409, "already_booked", ["แผนนี้ลงนัดใน HOSxP แล้ว ยังแก้หรือยกเลิกจากหน้านี้ไม่ได้"]);
}

async function verify(plan: RefillPlan, { context, lines }: Loaded) {
  assertNotBooked(plan);
  const diffs = qtyDiffs(plan, lines, (i) => i.qty[0], { removedIsFine: false });
  if (diffs.length) {
    // a verified plan whose quantity was changed again must not stay verified
    await assistExecute(
      "UPDATE refill_plans SET status = 'draft', verified_by = NULL, verified_at = NULL WHERE id = $1 AND status = 'verified'",
      [plan.id],
    );
    throw new RefillError(422, "qty_mismatch", [...diffs, "แก้ใน HOSxP แล้วกดบันทึก รอสักครู่ แล้วกดตรวจอีกครั้ง"]);
  }
  await assistExecute(
    "UPDATE refill_plans SET status = 'verified', verified_by = $2, verified_at = now() WHERE id = $1 AND status IN ('draft', 'verified')",
    [plan.id, context.staff],
  );
}

/** Only with the original quantities back in HOSxP: otherwise the patient would silently lose the later rounds. */
async function cancel(plan: RefillPlan, { context, lines }: Loaded) {
  assertNotBooked(plan);
  const diffs = qtyDiffs(plan, lines, (i) => i.total, { removedIsFine: true });
  if (diffs.length)
    throw new RefillError(422, "qty_not_restored", ["คืนจำนวนเดิมใน HOSxP แล้วกดบันทึกก่อน จึงจะยกเลิกแผนได้", ...diffs]);
  const { rowCount } = await assistExecute(
    "UPDATE refill_plans SET status = 'cancelled', cancelled_by = $2, cancelled_at = now() WHERE id = $1 AND status IN ('draft', 'verified')",
    [plan.id, context.staff],
  );
  if (rowCount !== 1) throw planChanged(); // e.g. another PC started booking meanwhile
}

/** Give every refill its hos_guid once and for all, before HOSxP is touched: a retry finds earlier rows by it. */
async function refillGuids(plan: RefillPlan): Promise<Booking["refills"]> {
  for (let round = 2; round <= plan.dates.length; round++)
    await assistExecute("UPDATE refill_rounds SET hos_guid = $3 WHERE plan_id = $1 AND round_no = $2 AND hos_guid IS NULL", [
      plan.id, round, `{${randomUUID().toUpperCase()}}`,
    ]);
  return assistQuery<Booking["refills"][number]>(
    "SELECT round_no AS round, due_date AS date, hos_guid AS guid FROM refill_rounds WHERE plan_id = $1 AND round_no > 1 ORDER BY round_no",
    [plan.id],
  );
}

/**
 * Book the plan's refills in HOSxP. Safe to run again after any failure:
 * - one attempt at a time per plan (withHisWriter's lock), and every attempt first looks for the plan's own rows
 * - "booking" is stored before the first insert and goes back to "verified" only when nothing was booked, so a plan
 *   whose result is unknown can be neither cancelled nor booked twice
 */
async function book(plan: RefillPlan, req: RefillRequest, { context }: Loaded) {
  const db = bookingDb();
  if (!db) throw new RefillError(403, "booking_disabled", ["ยังไม่เปิดให้ลงนัด refill ใน HOSxP"]);
  await withHisWriter(plan.id, async (w) => {
    /** Reads on the master before anything is written: a failure is HOSxP's, and nothing is known to have changed. */
    const read: Query = (sql, params) =>
      w.query<never>(sql, params).catch((err: { code?: string }) => {
        console.error("[refill] HIS master read failed", err.code ?? "unknown"); // privacy: code only
        throw new RefillError(502, "writer_unavailable", ["อ่านข้อมูลจาก HOSxP เครื่องหลักไม่ได้ ลองใหม่อีกครั้ง"]);
      });
    // read again inside the lock: an earlier attempt may just have finished
    const [now] = await assistQuery<{ status: string; appointment_id: number; booked_db: string | null }>(
      "SELECT status, appointment_id, booked_db FROM refill_plans WHERE id = $1",
      [plan.id],
    );
    if (now?.status === "booked" || now?.status === "completed") return;
    if (now?.status !== "verified" && now?.status !== "booking")
      throw new RefillError(409, "not_verified", ["ต้องตรวจจำนวนใน HOSxP ให้ผ่านก่อนลงนัด"]);
    if (now.status === "booking" && now.booked_db !== db)
      throw new RefillError(409, "other_database", ["แผนนี้เริ่มลงนัดไว้ในฐานข้อมูลอื่น กรุณาแจ้งผู้ดูแลระบบ"]);
    const booking: Booking = {
      vn: context.vn, hn: context.hn, staff: context.staff, end: plan.end, rounds: plan.dates.length,
      appointmentId: Number(now.appointment_id),
      refills: await refillGuids(plan),
    };
    const backToVerified = () =>
      assistExecute(
        "UPDATE refill_plans SET status = 'verified', booked_db = NULL, booked_by = NULL WHERE id = $1 AND status = 'booking'",
        [plan.id],
      );

    let ids = await findBooked({ ...w, query: (sql, params = []) => read(sql, params) }, booking);
    if (!ids) {
      if (now.status === "booking") await backToVerified(); // the earlier attempt booked nothing
      // everything is checked once more on the master: what the replica showed may be behind
      // only that the plan's own visit is still locked: this account cannot read which one was opened last (see OPEN_VISITS)
      const locks = await read<Lock>(OPEN_VISIT, [req.machine, req.hn]);
      if (locks.length === 0) throw visitNotOpen();
      const lock = locks.find((l) => String(l.vn) === req.vn);
      if (!lock || withStaff(lock).staff !== req.staff) throw visitChanged();
      const lines = await read<{ id: string; qty: number | string; dispenseQty: number | string | null }>(DRUG_QTY, [req.vn]);
      const diffs = qtyDiffs(
        plan,
        lines.map((l) => ({ id: l.id, qty: Number(l.qty), dispenseQty: l.dispenseQty == null ? null : Number(l.dispenseQty) })),
        (i) => i.qty[0],
        { removedIsFine: false },
      );
      if (diffs.length) throw new RefillError(422, "qty_mismatch", ["จำนวนใน HOSxP เปลี่ยนไป จึงยังไม่ได้ลงนัด", ...diffs]);
      const [{ today }] = await read<{ today: string }>("SELECT CURDATE() AS today", []);
      if (plan.dates[1] <= today) throw new RefillError(422, "date_passed", ["วันนัดงวดที่ 2 ถึงกำหนดหรือผ่านไปแล้ว จึงลงนัดตามแผนนี้ไม่ได้"]);
      const { holidays, holidaysUntil } = context; // may have changed since the plan was saved
      const problems = refillProblems({ ...plan, holidays, holidaysUntil });
      if (problems.length) throw new RefillError(422, "invalid_plan", ["แผนนี้ใช้ลงนัดไม่ได้แล้ว", ...problems]);

      const { rowCount } = await assistExecute(
        "UPDATE refill_plans SET status = 'booking', booked_db = $2, booked_by = $3 WHERE id = $1 AND status = 'verified'",
        [plan.id, db, context.staff],
      );
      if (rowCount !== 1) throw planChanged(); // cancelled or put back to draft meanwhile
      try {
        ids = await bookAll(w, booking);
      } catch (err) {
        if (err instanceof CommitUnknown)
          throw new RefillError(502, "booking_unknown", [
            "ไม่ได้รับคำยืนยันจาก HOSxP ว่าลงนัดสำเร็จหรือไม่",
            "กดลงนัดอีกครั้ง ระบบจะตรวจก่อนและไม่เพิ่มนัดซ้ำ ระหว่างนี้อย่าเพิ่งลงนัด refill เองใน HOSxP",
          ]);
        await backToVerified();
        if (err instanceof RefillError) throw err;
        console.error("[refill] booking failed", (err as { code?: string } | null)?.code ?? "unknown"); // privacy: code only
        throw new RefillError(502, "booking_failed", ["ลงนัดใน HOSxP ไม่สำเร็จ ไม่มีนัดถูกเพิ่ม ลองใหม่อีกครั้ง"]);
      }
    }

    const booked = ids;
    await assistTransaction(async (pg) => {
      for (const [i, r] of booking.refills.entries())
        await pg.query("UPDATE refill_rounds SET oapp_id = $3 WHERE plan_id = $1 AND round_no = $2", [plan.id, r.round, booked[i]]);
      await pg.query(
        `UPDATE refill_plans SET status = 'booked', booked_at = now(), booked_db = $2, booked_by = COALESCE(booked_by, $3)
         WHERE id = $1 AND status IN ('booking', 'verified')`,
        [plan.id, db, context.staff],
      );
    });
  });
}

const visitChanged = () =>
  new RefillError(409, "visit_changed", ["visit หรือผู้ใช้ HOSxP ของเครื่องนี้เปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่"]);

/** Runs one action on the visit this PC has open and returns its new state. Only "book" writes to HOSxP. */
export async function refillAction(req: RefillRequest, machineId: number): Promise<RefillContext> {
  const loaded = await load(req.machine, req.hn);
  const { context, lines, visit } = loaded;
  if (context.vn !== req.vn || context.staff !== req.staff)
    throw visitChanged();
  if (context.otherVisits.length > 0 && !req.visitConfirmed)
    throw new RefillError(409, "many_visits", [
      "เครื่องนี้ล็อกคนไข้นี้ไว้มากกว่า 1 visit ต้องยืนยัน visit ก่อนบันทึก",
      "กดโหลดข้อมูลใหม่ ถ้าไม่มีปุ่มยืนยัน visit ให้อัปเดต agent",
    ]);
  if (req.action === "create") {
    await create(req, loaded, machineId);
  } else if (req.action === "give" || req.action === "ungive") {
    if (!context.due.some((d) => d.plan.id === req.planId)) throw planChanged();
    if (req.action === "give") await give(req, context, visit, machineId);
    else await ungive(req, visit, machineId);
  } else {
    const plan = context.plan;
    if (!plan || plan.id !== req.planId) throw planChanged();
    if (req.action === "verify") await verify(plan, loaded);
    else if (req.action === "cancel") await cancel(plan, loaded);
    else await book(plan, req, loaded);
  }
  return withPlans(context, lines, visit, await plansFor(context.hn, context.vn));
}
