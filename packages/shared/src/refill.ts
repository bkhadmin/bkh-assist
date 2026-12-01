import { z } from "zod";

/**
 * Refill (งานเภสัชกรรม): the pharmacy gives part of a visit's drugs now and the rest on refill dates before the
 * doctor's appointment. The dates and quantities are worked out here, so the agent's preview and the server's
 * check before saving are the same code. No imports from sibling files: the tests load this file directly.
 *
 * Dates are "YYYY-MM-DD" hospital dates. A plan has N rounds: round 1 is the visit day, rounds 2..N are refill
 * dates, and the doctor's appointment (`end`) follows the last round.
 */
export const REFILL_MODULE = "Pharmacy";
export const REFILL_MIN_ROUNDS = 2;
export const REFILL_MAX_ROUNDS = 5;

const DAY_MS = 86_400_000;
const dayNo = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY_MS;
const ymdOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => dayNo(to) - dayNo(from);
/** 0 = Sunday … 6 = Saturday */
export const weekdayOf = (ymd: string) => new Date(dayNo(ymd) * DAY_MS).getUTCDay();

/**
 * Start dates of every round ([visit day, refill, …]), or null when there is no room. Each refill aims at an equal
 * share of the days up to the doctor's appointment, then moves to the nearest EARLIER open clinic day (the least
 * stock leaves first); only when there is none, to a later one.
 */
export function proposeDates(start: string, end: string, rounds: number, cal: { holidays: string[]; clinicDays: number[] }): string[] | null {
  const [first, last] = [dayNo(start), dayNo(end)];
  const closed = new Set(cal.holidays);
  const open = (day: number) => {
    const ymd = ymdOf(day);
    return !closed.has(ymd) && cal.clinicDays.includes(weekdayOf(ymd));
  };
  const days = [first];
  for (let k = 1; k < rounds; k++) {
    const prev = days[k - 1];
    const target = first + Math.floor((k * (last - first)) / rounds);
    let day = target;
    while (day > prev && !open(day)) day--;
    if (day <= prev) {
      day = Math.max(target, prev) + 1;
      while (day < last && !open(day)) day++;
    }
    if (day >= last) return null;
    days.push(day);
  }
  return days.map(ymdOf);
}

/** Tablets needed from one date to the next, rounded up (1e-9: 0.1 × 30 must not become 4). */
export const needFor = (perDay: number, from: string, to: string) => Math.ceil(perDay * daysBetween(from, to) - 1e-9);

/** Each round lasts until the next round's date; the last round gets the rest, so the sum is always `total`. */
export function splitQty(total: number, perDay: number, dates: string[]): number[] {
  let rest = total;
  return dates.map((date, i) => {
    const qty = i === dates.length - 1 ? rest : Math.min(rest, needFor(perDay, date, dates[i + 1]));
    rest -= qty;
    return qty;
  });
}

/** Days before `end` on which the whole order has run out (0 = it lasts). */
export const daysShort = (total: number, perDay: number, start: string, end: string) =>
  Math.max(0, daysBetween(start, end) - Math.floor(total / perDay + 1e-9));

/**
 * Why a plan may not be saved (Thai, shown as is); empty = fine. A refill date off the clinic days is allowed: the
 * pharmacist may have agreed it with the clinic. Not enough tablets to reach the next round is never allowed.
 */
export function refillProblems(p: {
  start: string;
  end: string;
  dates: string[];
  holidays: string[];
  /** last date in HOSxP's holiday table; a later date may hide a holiday */
  holidaysUntil: string | null;
  items: { name: string; total: number; perDay: number; qty: number[] }[];
}): string[] {
  const out: string[] = [];
  const n = p.dates.length;
  if (n < REFILL_MIN_ROUNDS || n > REFILL_MAX_ROUNDS) return [`แบ่งได้ ${REFILL_MIN_ROUNDS}–${REFILL_MAX_ROUNDS} งวด`];
  if (p.dates.some((d) => Number.isNaN(dayNo(d)))) return ["มีวันนัดที่ยังไม่ได้ใส่หรือไม่ถูกต้อง"];
  if (p.dates[0] !== p.start) out.push("งวดที่ 1 ต้องเป็นวันที่มารับบริการ");
  if (p.dates.some((d, i) => i > 0 && d <= p.dates[i - 1])) out.push("วันนัดต้องเรียงจากก่อนไปหลัง และไม่ซ้ำกัน");
  if (p.dates[n - 1] >= p.end) out.push("วันนัด refill ต้องอยู่ก่อนวันนัดพบแพทย์");
  const closed = new Set(p.holidays);
  p.dates.slice(1).forEach((d, i) => {
    if (closed.has(d)) out.push(`งวดที่ ${i + 2} ตรงกับวันหยุด`);
    else if (!p.holidaysUntil || d > p.holidaysUntil) out.push(`งวดที่ ${i + 2}: HOSxP ยังไม่ได้กรอกวันหยุดถึงวันนี้`);
  });
  if (out.length) return out; // the quantities depend on the dates
  if (!p.items.length) out.push("ยังไม่ได้เลือกยา");
  for (const it of p.items) {
    if (!(it.perDay > 0)) {
      out.push(`${it.name}: ใส่จำนวนที่ใช้ต่อวัน`);
      continue;
    }
    if (it.qty.length !== n || it.qty.some((q) => !Number.isInteger(q) || q < 1)) {
      out.push(`${it.name}: ทุกงวดต้องได้ยาอย่างน้อย 1 (ยาอาจไม่พอแบ่ง ${n} งวด)`);
      continue;
    }
    if (it.qty.reduce((a, b) => a + b, 0) !== it.total) out.push(`${it.name}: จำนวนรวมทุกงวดต้องเท่ากับ ${it.total}`);
    let given = 0;
    for (let i = 0; i < n - 1; i++) {
      given += it.qty[i];
      if (given < needFor(it.perDay, p.start, p.dates[i + 1])) {
        out.push(`${it.name}: ยาไม่พอถึงงวดที่ ${i + 2}`);
        break;
      }
    }
  }
  return out;
}

/** Fixed times a day. Other HOSxP codes are PRN, not daily, or wrong in opi_frequency_code (e.g. MWF = 1 a day). */
const TIMES_A_DAY: Record<string, number> = { OD: 1, BID: 2, TID: 3, QID: 4 };
/** "when needed", "every n hours", alternate days, weekly…: not a fixed amount a day. */
const NOT_DAILY = /เวลา\s*(?:มี|ปวด|เป็น)|เมื่อ\s*(?:มี|ปวด)|ถ้า|ทุก|เว้น|สัปดาห์|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์/;
const AMOUNT = /(ครึ่ง|\d+\s*\/\s*\d+|\d+(?:\.\d+)?)\s*(?:เม็ด|แคปซูล)/g;

/** Every amount in the usage text ("ครั้งละ 1/2 เม็ด" = 0.5); null when one cannot be read as a number ("1 เม็ดครึ่ง"). */
function amountsIn(text: string): number[] | null {
  if (/(?:เม็ด|แคปซูล)\s*ครึ่ง/.test(text)) return null;
  return [...text.matchAll(AMOUNT)].map(([, a]) => {
    const [top, bottom = "1"] = a.split("/");
    return a === "ครึ่ง" ? 0.5 : Number(top) / Number(bottom);
  });
}

/**
 * Suggested amount a day, only for the pharmacist to confirm; null = they type it. Only tablets and capsules (the
 * order's qty counts the same unit). Never when the label and the HOSxP code disagree, or the label has several
 * amounts (1 เช้า, 2 เย็น). 2026-11-27: 145 of 146 comparable items agreed, the other was 1 by code but half a tablet
 * on the label.
 */
export function suggestPerDay(d: { units: string | null; usage: string; dose: number | null; frequency: string | null }): number | null {
  if (!/เม็ด|แคปซูล|\b(?:tab|cap)/i.test(d.units ?? "") || NOT_DAILY.test(d.usage)) return null;
  const amounts = amountsIn(d.usage);
  if (!amounts || amounts.length > 1 || amounts.some((a) => !(a > 0 && Number.isFinite(a)))) return null;
  const dose = d.dose && d.dose > 0 ? d.dose : null;
  if (dose != null && amounts.length === 1 && Math.abs(amounts[0] - dose) > 1e-6) return null;
  const codeTimes = TIMES_A_DAY[(d.frequency ?? "").trim().toUpperCase()] ?? null;
  const textTimes = Number(/วันละ\s*(\d+)\s*ครั้ง/.exec(d.usage)?.[1]) || null;
  if (codeTimes != null && textTimes != null && codeTimes !== textTimes) return null;
  const amount = amounts[0] ?? dose;
  const times = textTimes ?? codeTimes;
  return amount != null && times != null ? amount * times : null;
}

/** Weekdays the clinic really runs: at least 10% of its recent appointments; the doctor's own days when there are 20+. */
export function clinicDaysFrom(rows: { weekday: number; total: number; byDoctor: number }[], appointmentDate: string): number[] {
  const sum = (key: "total" | "byDoctor") => rows.reduce((s, r) => s + r[key], 0);
  const key = sum("byDoctor") >= 20 ? "byDoctor" : "total";
  const all = sum(key);
  const days = rows.filter((r) => all > 0 && r[key] / all >= 0.1).map((r) => r.weekday);
  return [...new Set([...days, weekdayOf(appointmentDate)])].sort(); // the nurse booked this one, so it is open
}

/** One visit's record of giving refill drugs. nextDue null = the round is closed; a date = the rest of it is owed then. */
export type RefillGiven = { round: number; nextDue: string | null };

/**
 * Which refill comes next, from the records in the order they were saved: the first round (2..N) that is not closed,
 * on its planned date or on the date its owed drugs are to be picked up. When every round is closed but drugs are
 * left (the pharmacist gave less), the last round stays open until the doctor's appointment. Null = nothing is left.
 */
export function nextRefill(p: { dates: string[]; end: string; given: RefillGiven[]; left: number }): { round: number; due: string; owed: boolean } | null {
  if (p.left <= 0) return null;
  for (let round = 2; round <= p.dates.length; round++) {
    const records = p.given.filter((g) => g.round === round);
    if (records.some((g) => g.nextDue === null)) continue;
    const owed = records.at(-1)?.nextDue ?? null;
    return { round, due: owed ?? p.dates[round - 1], owed: owed !== null };
  }
  return { round: p.dates.length, due: p.end, owed: true };
}

/**
 * Suggested quantity to give now, for the pharmacist to change: with everything given so far (`given`, round 1
 * included) it lasts from the plan's start to the next round; the last round gives all that is left. Counting from
 * the start means an early visit, a late one or a partial one corrects itself.
 */
export function suggestGive(p: { start: string; dates: string[]; round: number; total: number; given: number; perDay: number }): number {
  const left = Math.max(0, p.total - p.given);
  if (p.round >= p.dates.length) return left;
  return Math.min(left, Math.max(0, needFor(p.perDay, p.start, p.dates[p.round]) - p.given));
}

/**
 * Why a visit's refill may not be recorded (Thai, shown as is); empty = fine. The quantity may differ from the plan
 * (the pharmacist adjusts it to the appointment days), but never exceeds what the doctor ordered, and another usage
 * or an unknown one (`problem`) goes back to the doctor.
 */
export function giveProblems(p: {
  today: string;
  end: string;
  nextDue: string | null;
  holidays: string[];
  holidaysUntil: string | null;
  items: { name: string; left: number; ordered: number; problem: string | null }[];
}): string[] {
  const out: string[] = [];
  if (!p.items.some((i) => i.ordered > 0)) out.push("ยังไม่พบยาของแผนนี้ในใบสั่งยา สั่งใน HOSxP แล้วกดบันทึกก่อน");
  for (const i of p.items) {
    if (i.ordered > 0 && i.problem) out.push(`${i.name}: ${i.problem}`);
    else if (i.ordered > i.left) out.push(`${i.name}: สั่ง ${i.ordered} เกินจำนวนคงเหลือ ${i.left}`);
  }
  if (p.nextDue !== null) {
    if (Number.isNaN(dayNo(p.nextDue))) out.push("ใส่วันที่มารับยาส่วนที่ค้าง");
    else if (p.nextDue <= p.today) out.push("วันที่มารับยาส่วนที่ค้างต้องหลังวันนี้");
    else if (p.nextDue > p.end) out.push("วันที่มารับยาส่วนที่ค้างต้องไม่เกินวันนัดพบแพทย์");
    else if (p.holidays.includes(p.nextDue)) out.push("วันที่มารับยาส่วนที่ค้างตรงกับวันหยุด");
    else if (!p.holidaysUntil || p.nextDue > p.holidaysUntil) out.push("HOSxP ยังไม่ได้กรอกวันหยุดถึงวันที่มารับยาส่วนที่ค้าง");
    if (p.items.every((i) => i.ordered >= i.left)) out.push("จ่ายครบตามที่แพทย์สั่งแล้ว ไม่มียาค้าง");
  }
  return out;
}

const Ymd = z.iso.date();
const Login = z.string().trim().min(1).max(100);

/** A saved plan. `items[].qty[i]` and `dates[i]` belong to round i + 1. */
export const RefillPlanSchema = z.object({
  id: z.number().int(),
  /**
   * draft = saved, HOSxP's qty not checked yet; verified = HOSxP has round 1's qty; booking = an attempt to book
   * started and its result is not known (book again: nothing is booked twice); booked = the refills are in HOSxP;
   * completed = everything the doctor ordered has been given
   */
  status: z.enum(["draft", "verified", "booking", "booked", "completed"]),
  /** HOSxP database the refills were booked in (not the live one while testing); null = not booked */
  bookedDb: z.string().nullable().default(null),
  start: Ymd,
  end: Ymd,
  dates: z.array(Ymd),
  createdBy: z.string(),
  items: z.array(
    z.object({ id: z.string(), name: z.string(), units: z.string(), usage: z.string(), total: z.number(), perDay: z.number(), qty: z.array(z.number()) }),
  ),
});
export type RefillPlan = z.infer<typeof RefillPlanSchema>;

/** Earlier visits whose quantity in HOSxP (`now`) is no longer what our records count: what is left would be wrong. */
const PastChanges = z.array(z.object({ name: z.string(), round: z.number().int(), date: Ymd, recorded: z.number(), now: z.number() }));

/** A booked plan from an earlier visit of this patient: this visit's refill is given from it. */
export const RefillDueSchema = z.object({
  plan: RefillPlanSchema,
  /** the round this visit gives (or gave, when `saved`) */
  round: z.number().int(),
  /** its date: planned, or the pick-up date of owed drugs */
  due: Ymd,
  owed: z.boolean(),
  /** this visit's record, when it was already saved; null = not recorded */
  saved: z.object({ nextDue: Ymd.nullable() }).nullable(),
  /** a warning the pharmacist must confirm before saving */
  past: PastChanges.default([]),
  items: z.array(
    z.object({
      /** = plan.items[].id */
      id: z.string(),
      name: z.string(),
      units: z.string(),
      usage: z.string(),
      total: z.number(),
      /** given before this visit, round 1 included; left = total - given */
      given: z.number(),
      suggested: z.number(),
      /** quantity of this drug in this visit's HOSxP order now; 0 = not ordered */
      ordered: z.number(),
      /** quantity in this visit's saved record; null = nothing saved. Not equal to `ordered` = HOSxP changed since: save again */
      recorded: z.number().nullable().default(null),
      /** the label text ordered now, when it differs from the plan's although the usage code is the same; null = no difference. A warning the pharmacist must confirm */
      usageNow: z.string().nullable().default(null),
      /** why this order cannot count (another usage, the order and dispensing quantities differ …), Thai; null = fine */
      problem: z.string().nullable(),
      /** ordered by another doctor than the plan's order: a warning, not a refusal */
      otherDoctor: z.boolean(),
    }),
  ),
});
export type RefillDue = z.infer<typeof RefillDueSchema>;

/**
 * `GET /api/agent/refill?hn=&machine=` and the answer to every POST: the visit open on this machine in HOSxP
 * (vn_lock). Never names/CID of the patient. `staff` = HOSxP login that has it open, shown before saving.
 */
export const RefillContextSchema = z.object({
  hn: z.string(),
  vn: z.string(),
  staff: z.string(),
  start: Ymd,
  /** time of the visit, "HH:MM": shown with `start`, so the user can compare the visit with HOSxP */
  time: z.string().nullable().default(null),
  /** this patient's other visits this PC still has locked (locks can be left behind): this one was opened last, and the user must confirm it */
  otherVisits: z.array(z.object({ date: Ymd, time: z.string().nullable() })).default([]),
  /** id = opitemrece.hos_guid: one order line (a drug may be ordered twice) */
  items: z.array(
    z.object({ id: z.string(), name: z.string(), units: z.string(), usage: z.string(), qty: z.number(), perDay: z.number().nullable(),
      /** the drug is in another unfinished plan of this patient: it cannot be split again */
      inPlan: z.boolean().default(false) }),
  ),
  /** future appointments booked in this visit by the nurse; one is the plan's end */
  appointments: z.array(z.object({ id: z.number().int(), date: Ymd, time: z.string().nullable(), clinic: z.string(), clinicDays: z.array(z.number().int()) })),
  /** HOSxP holidays (weekends included) up to the last appointment */
  holidays: z.array(Ymd),
  /** last date in HOSxP's holiday table: later dates cannot be trusted */
  holidaysUntil: Ymd.nullable(),
  /** false = preview only: the server refuses to save a plan */
  canSave: z.boolean(),
  /** HOSxP database that refills would be booked in; null = booking is off */
  bookingDb: z.string().nullable().default(null),
  /** the plan made in this visit */
  plan: RefillPlanSchema.nullable(),
  /** that plan was checked, but HOSxP no longer has round 1's quantities (Thai, one per drug): what is left for later rounds would be wrong */
  changed: z.array(z.string()).default([]),
  /** booked plans made in earlier visits that this visit can give from (or already did) */
  due: z.array(RefillDueSchema).default([]),
  /** what this visit gave from plans that a newer visit has given from since: read only. `now` = HOSxP's quantity (not `recorded` = changed since) */
  closed: z
    .array(z.object({ planId: z.number().int(), round: z.number().int(), rounds: z.number().int(), items: z.array(z.object({ name: z.string(), recorded: z.number(), now: z.number() })) }))
    .default([]),
});
export type RefillContext = z.infer<typeof RefillContextSchema>;

const Base = { machine: z.string().trim().min(1).max(100), hn: z.string().regex(/^\d{1,9}$/), vn: z.string().trim().min(1).max(20), staff: Login, visitConfirmed: z.boolean().optional() };
/**
 * `POST /api/agent/refill`. vn and staff are what the user saw: the server refuses when either changed since.
 * visitConfirmed: needed while there are otherVisits. Older agents never send it, so they cannot save then.
 */
export const RefillRequestSchema = z.discriminatedUnion("action", [
  z.object({
    ...Base,
    action: z.literal("create"),
    appointmentId: z.number().int().positive(),
    dates: z.array(Ymd).min(REFILL_MIN_ROUNDS).max(REFILL_MAX_ROUNDS),
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(64),
          perDay: z.number().positive().max(1000),
          qty: z.array(z.number().int().positive().max(100_000)).min(REFILL_MIN_ROUNDS).max(REFILL_MAX_ROUNDS),
        }),
      )
      .min(1)
      .max(50),
  }),
  z.object({ ...Base, action: z.literal("verify"), planId: z.number().int().positive() }),
  z.object({ ...Base, action: z.literal("book"), planId: z.number().int().positive() }),
  /**
   * record what this visit gave. `items` = what the user saw (the ordered quantity, 0 = not ordered, and usageNow,
   * which they confirmed when it is not null), `past` = the changes they confirmed: refused when HOSxP differs
   */
  z.object({
    ...Base,
    action: z.literal("give"),
    planId: z.number().int().positive(),
    nextDue: Ymd.nullable(),
    past: PastChanges.max(500).default([]),
    items: z.array(z.object({ id: z.string().min(1).max(64), ordered: z.number().int().min(0).max(100_000), usageNow: z.string().max(2000).nullable() })).min(1).max(50),
  }),
  /** remove this visit's record, only when its drugs are no longer ordered in HOSxP */
  z.object({ ...Base, action: z.literal("ungive"), planId: z.number().int().positive() }),
  z.object({ ...Base, action: z.literal("cancel"), planId: z.number().int().positive() }),
]);
export type RefillRequest = z.infer<typeof RefillRequestSchema>;

/**
 * `GET /api/agent/refill-notice?hn=&machine=`: unfinished plans of the patient on screen. What a machine may see
 * depends on its modules (the highest wins):
 * - pharmacy (Pharmacy): every unfinished plan, with the drugs left
 * - doctor (Doctorcheck): plans whose drugs may be split already (not drafts), with the drugs left, to avoid ordering them again
 * - basic (OPDVisitcheck): booked plans, round and date only, no drugs
 * - none: an empty list
 */
export const RefillNoticeSchema = z.object({
  planId: z.number().int(),
  status: RefillPlanSchema.shape.status,
  /** next round to give, of `rounds`, and its date (a pick-up of owed drugs when `owed`) */
  round: z.number().int(),
  rounds: z.number().int(),
  due: Ymd,
  owed: z.boolean(),
  /** the day the plan was made, and the doctor's appointment */
  start: Ymd,
  end: Ymd,
  /** drugs not given yet; empty at level basic */
  items: z.array(z.object({ name: z.string(), units: z.string(), left: z.number() })),
});
export type RefillNotice = z.infer<typeof RefillNoticeSchema>;
export const RefillNoticesSchema = z.object({
  hn: z.string(),
  level: z.enum(["none", "basic", "doctor", "pharmacy"]),
  notices: z.array(RefillNoticeSchema),
});
export type RefillNotices = z.infer<typeof RefillNoticesSchema>;

/** How a call to the patient ended. */
export const RefillContactResultSchema = z.enum(["reached", "no_answer", "other"]);
export type RefillContactResult = z.infer<typeof RefillContactResultSchema>;

/**
 * `GET /api/agent/refill-list?machine=` and the answer to its POST, for machines with the Pharmacy module only:
 * unfinished plans to act on, the earliest date first. That is booked plans due within `notifyDays` days or overdue,
 * and plans from before today that were never booked. HN only, never names/CID.
 */
export const RefillListSchema = z.object({
  today: Ymd,
  notifyDays: z.number().int(),
  rows: z.array(
    RefillNoticeSchema.extend({
      hn: z.string(),
      lastContact: z.object({ at: z.string(), result: RefillContactResultSchema, note: z.string(), by: z.string() }).nullable(),
    }),
  ),
});
export type RefillList = z.infer<typeof RefillListSchema>;
/** `POST /api/agent/refill-list`: record a call. Who called = the latest HOSxP login on this PC today (onlineuser). */
export const RefillContactRequestSchema = z.object({
  machine: Base.machine,
  planId: z.number().int().positive(),
  result: RefillContactResultSchema,
  note: z.string().trim().max(300),
});
export type RefillContactRequest = z.infer<typeof RefillContactRequestSchema>;
