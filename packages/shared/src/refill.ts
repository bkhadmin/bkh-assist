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

const Ymd = z.iso.date();
const Login = z.string().trim().min(1).max(100);

/** A saved plan. `items[].qty[i]` and `dates[i]` belong to round i + 1. */
export const RefillPlanSchema = z.object({
  id: z.number().int(),
  /**
   * draft = saved, HOSxP's qty not checked yet; verified = HOSxP has round 1's qty; booking = an attempt to book
   * started and its result is not known (book again: nothing is booked twice); booked = the refills are in HOSxP
   */
  status: z.enum(["draft", "verified", "booking", "booked"]),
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

/**
 * `GET /api/agent/refill?hn=&machine=` and the answer to every POST: the visit open on this machine in HOSxP
 * (vn_lock). Never names/CID of the patient. `staff` = HOSxP login that has it open, shown before saving.
 */
export const RefillContextSchema = z.object({
  hn: z.string(),
  vn: z.string(),
  staff: z.string(),
  start: Ymd,
  /** id = opitemrece.hos_guid: one order line (a drug may be ordered twice) */
  items: z.array(
    z.object({ id: z.string(), name: z.string(), units: z.string(), usage: z.string(), qty: z.number(), perDay: z.number().nullable() }),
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
  plan: RefillPlanSchema.nullable(),
});
export type RefillContext = z.infer<typeof RefillContextSchema>;

const Base = { machine: z.string().trim().min(1).max(100), hn: z.string().regex(/^\d{1,9}$/), vn: z.string().trim().min(1).max(20), staff: Login };
/** `POST /api/agent/refill`. vn and staff are what the user saw: the server refuses when either changed since. */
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
  z.object({ ...Base, action: z.literal("cancel"), planId: z.number().int().positive() }),
]);
export type RefillRequest = z.infer<typeof RefillRequestSchema>;
