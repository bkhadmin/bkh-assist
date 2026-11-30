// Run: node --test --experimental-strip-types apps/web/src/lib/refill/plan.test.ts
// The code under test is shared with the agent: packages/shared/src/refill.ts (that package has no test setup).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RefillRequestSchema, clinicDaysFrom, daysShort, giveProblems, nextRefill, proposeDates, suggestGive, refillProblems, splitQty, suggestPerDay, weekdayOf,
} from "../../../../../packages/shared/src/refill.ts";

const [START, END] = ["2026-11-27", "2027-01-26"]; // Friday, and a Tuesday 60 days later
const TUE = [2];

test("the agreed example: 120 tablets, 2 a day, 2 rounds, Tuesday clinic", () => {
  assert.equal(weekdayOf(START), 5);
  const dates = proposeDates(START, END, 2, { holidays: ["2026-12-27"], clinicDays: TUE });
  assert.deepEqual(dates, [START, "2026-12-22"]);
  assert.deepEqual(splitQty(120, 2, dates!), [50, 70]);
  assert.equal(daysShort(120, 2, START, END), 0);
});

test("proposeDates: skips holidays to an earlier clinic day, moves later only when none is left, null without room", () => {
  assert.deepEqual(proposeDates(START, END, 2, { holidays: ["2026-12-22"], clinicDays: TUE }), [START, "2026-12-15"]);
  // target Wed 2 Dec; the only earlier Tuesday (1 Dec) is closed, so the next one
  assert.deepEqual(proposeDates(START, "2026-12-09", 2, { holidays: ["2026-12-01"], clinicDays: TUE }), [START, "2026-12-08"]);
  assert.equal(proposeDates(START, "2026-12-08", 5, { holidays: [], clinicDays: TUE }), null);
  assert.equal(proposeDates(START, END, 2, { holidays: [], clinicDays: [] }), null);
  for (const rounds of [2, 3, 4, 5]) {
    const d = proposeDates(START, END, rounds, { holidays: [], clinicDays: TUE })!;
    assert.equal(d.length, rounds);
    assert.ok(d.slice(1).every((x, i) => x > d[i] && x < END && weekdayOf(x) === 2), String(rounds));
  }
});

test("splitQty: always sums to the total, rounds half tablets up, never goes below zero", () => {
  const dates = proposeDates(START, END, 3, { holidays: [], clinicDays: TUE })!;
  for (const [total, perDay] of [[120, 2], [31, 0.5], [90, 1.5], [10, 3]]) {
    const q = splitQty(total, perDay, dates);
    assert.equal(q.reduce((a, b) => a + b, 0), total);
    assert.ok(q.every((x) => Number.isInteger(x) && x >= 0));
  }
  assert.deepEqual(splitQty(20, 0.1, ["2026-11-01", "2026-12-01"]), [3, 17]); // 0.1 × 30 is 3, not 4
  assert.deepEqual(splitQty(20, 0.5, ["2026-11-01", "2026-11-12"]), [6, 14]); // 5.5 -> 6
  assert.equal(daysShort(100, 2, START, END), 10);
});

test("refillProblems: accepts a good plan and names what is wrong", () => {
  const item = { name: "ยา A", total: 120, perDay: 2, qty: [50, 70] };
  const plan = { start: START, end: END, dates: [START, "2026-12-22"], holidays: ["2026-12-31"], holidaysUntil: "2027-12-31", items: [item] };
  assert.deepEqual(refillProblems(plan), []);
  const says = (patch: object, re: RegExp) => assert.match(refillProblems({ ...plan, ...patch }).join("\n"), re);
  says({ dates: [START] }, /2–5 งวด/);
  says({ dates: [START, ""] }, /ไม่ถูกต้อง/);
  says({ dates: ["2026-11-28", "2026-12-22"] }, /งวดที่ 1/);
  says({ dates: [START, START] }, /เรียง/);
  says({ dates: [START, END] }, /ก่อนวันนัดพบแพทย์/);
  says({ dates: [START, "2026-12-31"] }, /งวดที่ 2 ตรงกับวันหยุด/);
  says({ holidaysUntil: "2026-12-21" }, /ยังไม่ได้กรอกวันหยุด/);
  says({ holidaysUntil: null }, /ยังไม่ได้กรอกวันหยุด/);
  says({ items: [] }, /ยังไม่ได้เลือกยา/);
  says({ items: [{ ...item, perDay: 0 }] }, /ต่อวัน/);
  says({ items: [{ ...item, qty: [120, 0] }] }, /อย่างน้อย 1/);
  says({ items: [{ ...item, qty: [60, 70] }] }, /เท่ากับ 120/);
  says({ items: [{ ...item, qty: [49, 71] }] }, /ไม่พอถึงงวดที่ 2/);
  // tablets left from an earlier, bigger round count for the next one
  const three = { dates: [START, "2026-12-08", "2026-12-22"], items: [{ ...item, qty: [40, 10, 70] }] };
  assert.deepEqual(refillProblems({ ...plan, ...three }), []);
});

test("suggestPerDay: only fixed daily tablets/capsules, and only when the code and the label agree", () => {
  const s = (usage: string, dose: number | null = null, frequency: string | null = null, units = "เม็ด") =>
    suggestPerDay({ units, usage, dose, frequency });
  assert.equal(s("รับประทาน ครั้งละ     1     เม็ด วันละ 2 ครั้ง หลังอาหาร เช้า-เย็น", 1, "BID"), 2);
  assert.equal(s("ครั้งละ ครึ่ง เม็ด วันละ 1 ครั้ง"), 0.5);
  assert.equal(s("ครั้งละ 1/2 เม็ด วันละ 2 ครั้ง"), 1);
  assert.equal(s("ครั้งละ ครึ่งเม็ด วันละ 1 ครั้ง", 1, "OD"), null); // seen in live data: code 1, label 0.5
  assert.equal(s("ใช้ตามแพทย์สั่ง", 2, "TID"), 6);
  assert.equal(s("ใช้ตามแพทย์สั่ง", 1, "MWF"), null); // three days a week, but 1 a day in opi_frequency_code
  assert.equal(s("ครั้งละ 1 เม็ด วันละ 3 ครั้ง เวลาปวด", 1, "TID"), null);
  assert.equal(s("ครั้งละ 1 เม็ด วันเว้นวัน", 1, "OD"), null);
  assert.equal(s("ครั้งละ 1 เม็ดครึ่ง วันละ 1 ครั้ง"), null);
  assert.equal(s("เช้า 1 เม็ด เย็น 2 เม็ด", 1, "BID"), null); // 3 a day, the code alone would say 2
  assert.equal(s("ครั้งละ 1 เม็ด เช้า-เย็น", 1, "BID"), 2);
  assert.equal(s("ครั้งละ 1 เม็ด วันละ 3 ครั้ง", 1, "BID"), null);
  assert.equal(s("ใช้ตามแพทย์สั่ง", 1, "BID", "TAB"), 2);
  assert.equal(s("ครั้งละ 1 ช้อนชา วันละ 3 ครั้ง", 1, "TID", "ขวด"), null);
});

test("clinicDaysFrom: the doctor's own days when known, else the clinic's; always the booked weekday", () => {
  const rows = [{ weekday: 1, total: 300, byDoctor: 2 }, { weekday: 2, total: 500, byDoctor: 40 }, { weekday: 4, total: 20, byDoctor: 0 }];
  assert.deepEqual(clinicDaysFrom(rows, "2027-01-26"), [2]);
  assert.deepEqual(clinicDaysFrom(rows.map((r) => ({ ...r, byDoctor: 1 })), "2027-01-26"), [1, 2]);
  assert.deepEqual(clinicDaysFrom([], "2027-01-28"), [4]);
});

test("RefillRequestSchema: rejects a bad date, a fraction of a tablet and an unknown action", () => {
  const ok = { action: "create", machine: "PC", hn: "1", vn: "2", staff: "x", appointmentId: 3, dates: [START, "2026-12-22"], items: [{ id: "g", perDay: 2, qty: [50, 70] }] };
  assert.ok(RefillRequestSchema.safeParse(ok).success);
  assert.ok(!RefillRequestSchema.safeParse({ ...ok, dates: [START, "2026-02-30"] }).success);
  assert.ok(!RefillRequestSchema.safeParse({ ...ok, items: [{ id: "g", perDay: 2, qty: [50.5, 69.5] }] }).success);
  assert.ok(!RefillRequestSchema.safeParse({ ...ok, action: "write" }).success);
});

test("nextRefill: the first open round, its owed date, then the last round while drugs are left", () => {
  const base = { dates: [START, "2026-12-15", "2027-01-05"], end: END, left: 84 };
  const next = (given: { round: number; nextDue: string | null }[], left = 84) => nextRefill({ ...base, given, left });
  assert.deepEqual(next([]), { round: 2, due: "2026-12-15", owed: false });
  assert.deepEqual(next([{ round: 2, nextDue: "2026-12-18" }]), { round: 2, due: "2026-12-18", owed: true });
  assert.deepEqual(next([{ round: 2, nextDue: "2026-12-18" }, { round: 2, nextDue: "2026-12-21" }]), { round: 2, due: "2026-12-21", owed: true });
  assert.deepEqual(next([{ round: 2, nextDue: "2026-12-18" }, { round: 2, nextDue: null }]), { round: 3, due: "2027-01-05", owed: false });
  assert.deepEqual(next([{ round: 2, nextDue: null }, { round: 3, nextDue: null }], 5), { round: 3, due: END, owed: true });
  assert.equal(next([{ round: 2, nextDue: null }], 0), null);
});

test("suggestGive: lasts to the next round and corrects earlier differences; the last round gives the rest", () => {
  const p = { start: START, dates: [START, "2026-12-15", "2027-01-05"], total: 120, perDay: 2 };
  assert.equal(suggestGive({ ...p, round: 2, given: 36 }), 42); // as planned: 18 days given, 21 days to go
  assert.equal(suggestGive({ ...p, round: 2, given: 30 }), 48); // less was given before
  assert.equal(suggestGive({ ...p, round: 2, given: 90 }), 0); // enough already
  assert.equal(suggestGive({ ...p, round: 3, given: 78 }), 42);
  assert.equal(suggestGive({ ...p, round: 3, given: 130 }), 0);
  assert.equal(suggestGive({ ...p, total: 50, round: 2, given: 36 }), 14); // never more than is left
});

test("giveProblems: any quantity up to what is left, another usage goes back to the doctor, owed dates are checked", () => {
  const item = { name: "ยา A", left: 84, ordered: 42, problem: null };
  const give = { today: "2026-12-14", end: END, nextDue: null, holidays: ["2026-12-31"], holidaysUntil: "2027-12-31", items: [item] };
  assert.deepEqual(giveProblems(give), []);
  assert.deepEqual(giveProblems({ ...give, items: [{ ...item, ordered: 10 }], nextDue: "2026-12-21" }), []);
  assert.deepEqual(giveProblems({ ...give, items: [item, { ...item, name: "ยา B", ordered: 0, problem: "ไม่เกี่ยว" }] }), []);
  const says = (patch: object, re: RegExp) => assert.match(giveProblems({ ...give, ...patch }).join("\n"), re);
  says({ items: [{ ...item, ordered: 0 }] }, /ยังไม่พบยา/);
  says({ items: [{ ...item, ordered: 85 }] }, /เกินจำนวนคงเหลือ 84/);
  says({ items: [{ ...item, problem: "วิธีใช้ไม่ตรงกับแผน" }] }, /ยา A: วิธีใช้ไม่ตรงกับแผน/);
  says({ nextDue: "" }, /ใส่วันที่/);
  says({ nextDue: "2026-12-14" }, /หลังวันนี้/);
  says({ nextDue: "2027-01-27" }, /ไม่เกินวันนัดพบแพทย์/);
  says({ nextDue: "2026-12-31" }, /วันหยุด/);
  says({ nextDue: "2026-12-21", holidaysUntil: null }, /ยังไม่ได้กรอกวันหยุด/);
  says({ nextDue: "2026-12-21", items: [{ ...item, ordered: 84 }] }, /ไม่มียาค้าง/);
});
