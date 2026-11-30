import "server-only";
import { randomUUID } from "node:crypto";
import {
  clinicDaysFrom, refillProblems, suggestPerDay,
  type RefillContext, type RefillPlan, type RefillRequest,
} from "@bkh/shared";
import { assistExecute, assistQuery, assistTransaction } from "@/lib/assist";
import { hisQuery } from "@/lib/his";
import { CommitUnknown, RefillError, bookAll, findBooked, type Booking } from "./booking";
import { bookingDb, withHisWriter } from "./his-writer";
import { APPOINTMENTS, CLINIC_DAYS, DRUG_LINES, DRUG_QTY, HOLIDAYS, HOLIDAYS_UNTIL, OPEN_VISIT } from "./sql";

/**
 * Off until our system can book the refill appointments and order the next rounds: a patient whose quantity was cut
 * without them would not get the rest. Turning it on needs only a web deploy (the agent follows `canSave`).
 */
const SAVE_ENABLED: boolean = false;

/** hisQuery, but a failure says that HOSxP (not our DB) could not be read. */
async function his<T>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    return await hisQuery<T>(sql, params);
  } catch (err) {
    console.error("[refill] HIS query failed", (err as { code?: string } | null)?.code ?? "unknown"); // privacy: code only
    throw new RefillError(502, "his_unavailable", ["อ่านข้อมูลจาก HOSxP ไม่ได้ ลองใหม่อีกครั้ง"]);
  }
}

type Line = {
  id: string;
  icode: string;
  usageCode: string | null;
  /** opitemrece.qty and opi_dispense.qty (null = no dispensing row) */
  qty: number;
  dispenseQty: number | null;
  item: RefillContext["items"][number];
};
type Loaded = { context: RefillContext; lines: Line[] };
type PlanItem = RefillPlan["items"][number];

type Query = <T>(sql: string, params: unknown[]) => Promise<T[]>;

/** `query`: the replica (hisQuery) to show the plan, the master right before booking. */
async function openVisit(query: Query, machine: string, hn: string) {
  const rows = await query<{ vn: string; staff: string | null; start: string; online: number | string }>(OPEN_VISIT, [machine, hn]);
  if (rows.length === 0)
    throw new RefillError(409, "visit_not_open", ["ไม่พบว่าเครื่องนี้เปิด visit ของคนไข้นี้อยู่ใน HOSxP", "เปิดหน้าจ่ายยาของคนไข้ค้างไว้ รอสักครู่ แล้วลองใหม่"]);
  if (rows.length > 1)
    throw new RefillError(409, "many_visits", ["เครื่องนี้เปิดคนไข้นี้ไว้มากกว่า 1 visit กรุณาปิดให้เหลือ visit เดียว"]);
  const [v] = rows;
  if (!v.staff || Number(v.online) !== 1)
    throw new RefillError(409, "staff_unknown", ["ยืนยันผู้ใช้ HOSxP ของเครื่องนี้ไม่ได้ กรุณาออกจาก HOSxP แล้วเข้าใหม่"]);
  return { vn: String(v.vn), staff: v.staff, start: v.start };
}

async function drugLines(vn: string): Promise<Line[]> {
  const rows = await his<{
    id: string; icode: string; qty: number | string; dispenseQty: number | string | null;
    name: string; strength: string | null; units: string | null;
    usageCode: string | null; spUse: string | null; howto: string | null;
    dose: number | string | null; frequency: string | null;
  }>(DRUG_LINES, [vn]);
  return rows.map((r) => {
    const usage = (r.howto ?? "").replace(/\s+/g, " ").trim();
    const qty = Number(r.qty);
    // a special usage (sp_use) replaces the usage code, so the code's dose would be wrong
    const perDay = r.spUse ? null : suggestPerDay({ units: r.units, usage, dose: r.dose == null ? null : Number(r.dose), frequency: r.frequency });
    return {
      id: r.id,
      icode: String(r.icode),
      usageCode: r.usageCode || null,
      qty,
      dispenseQty: r.dispenseQty == null ? null : Number(r.dispenseQty),
      item: { id: r.id, name: [r.name, r.strength].filter(Boolean).join(" "), units: r.units ?? "", usage, qty, perDay },
    };
  });
}

/** The visit's plan, unless it was cancelled. */
async function openPlan(vn: string): Promise<RefillPlan | null> {
  const [plan] = await assistQuery<{ id: string; status: RefillPlan["status"]; start: string; end: string; created_by: string; booked_db: string | null }>(
    `SELECT id, status, start_date AS start, end_date AS "end", created_by, booked_db
     FROM refill_plans WHERE vn = $1 AND status <> 'cancelled'`,
    [vn],
  );
  if (!plan) return null;
  const [rounds, items] = await Promise.all([
    assistQuery<{ due: string }>("SELECT due_date AS due FROM refill_rounds WHERE plan_id = $1 ORDER BY round_no", [plan.id]),
    assistQuery<PlanItem>(
      `SELECT i.order_guid AS id, i.drug_name AS name, i.units, i.usage_text AS usage, i.total_qty AS total,
              i.per_day::float8 AS "perDay", array_agg(r.qty ORDER BY r.round_no) AS qty
       FROM refill_plan_items i JOIN refill_round_items r ON r.item_id = i.id
       WHERE i.plan_id = $1 GROUP BY i.id ORDER BY i.id`,
      [plan.id],
    ),
  ]);
  return { id: Number(plan.id), status: plan.status, start: plan.start, end: plan.end, dates: rounds.map((r) => r.due), createdBy: plan.created_by, bookedDb: plan.booked_db, items };
}

async function load(machine: string, hn: string): Promise<Loaded> {
  const visit = await openVisit(his, machine, hn);
  const [lines, booked, [until], plan] = await Promise.all([
    drugLines(visit.vn),
    his<{ id: number | string; date: string; time: string | null; clinicCode: string; clinic: string | null; doctor: string | null }>(
      APPOINTMENTS,
      [visit.vn, visit.start],
    ),
    his<{ date: string | null }>(HOLIDAYS_UNTIL, []),
    openPlan(visit.vn),
  ]);
  const last = booked.at(-1)?.date;
  const [holidays, appointments] = await Promise.all([
    last ? his<{ date: string }>(HOLIDAYS, [visit.start, last]) : [],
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
  const context: RefillContext = {
    hn,
    ...visit,
    items: lines.map((l) => l.item),
    appointments,
    holidays: holidays.map((h) => h.date),
    holidaysUntil: until?.date ?? null,
    canSave: SAVE_ENABLED,
    bookingDb: bookingDb(),
    plan,
  };
  return { context, lines };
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
  const { start, holidays, holidaysUntil } = context;
  const problems = refillProblems({ start, end: appointment.date, dates: req.dates, holidays, holidaysUntil, items });
  if (problems.length) throw new RefillError(422, "invalid_plan", problems);

  try {
    await assistTransaction(async (db) => {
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
  if (plan.status === "booked")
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

const planChanged = () => new RefillError(409, "plan_changed", ["แผนนี้เปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่"]);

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
    if (now?.status === "booked") return;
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
      const visit = await openVisit(read, req.machine, req.hn);
      if (visit.vn !== req.vn || visit.staff !== req.staff) throw visitChanged();
      const lines = await read<{ id: string; qty: number | string; dispenseQty: number | string | null }>(DRUG_QTY, [visit.vn]);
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
  const { context } = loaded;
  if (context.vn !== req.vn || context.staff !== req.staff)
    throw visitChanged();
  if (req.action === "create") {
    await create(req, loaded, machineId);
  } else {
    const plan = context.plan;
    if (!plan || plan.id !== req.planId) throw planChanged();
    if (req.action === "verify") await verify(plan, loaded);
    else if (req.action === "cancel") await cancel(plan, loaded);
    else await book(plan, req, loaded);
  }
  return { ...context, plan: await openPlan(context.vn) };
}
