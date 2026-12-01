// Run: node --test --experimental-strip-types apps/agent/src/renderer/refill-text.test.ts
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

// The sources import siblings without ".ts" (bundler style): map those for Node, as lab-tick.test.ts does.
type Next = (spec: string, ctx: unknown) => unknown;
(nodeModule as unknown as { registerHooks(h: { resolve(s: string, c: unknown, n: Next): unknown }): void }).registerHooks({
  resolve: (spec, ctx, next) => next(/^\.\.?\/[^.]*$/.test(spec) ? `${spec}.ts` : spec, ctx),
});
const { belowSuggestion, changedAfterSave, dayAfter, dayDifference, dueWarnings, groupRows, noticeText, pastText, usageChanged } = await import("./refill-text");

const TODAY = "2026-12-22";
const notice = { planId: 1, status: "booked" as const, round: 2, rounds: 3, due: TODAY, owed: false, start: "2026-11-27", end: "2027-01-26", items: [] };

test("noticeText: date, owed, overdue, and the states without a sure booking", () => {
  assert.equal(noticeText(notice, TODAY), "งวด 2/3 · 22 ธ.ค.");
  assert.equal(noticeText({ ...notice, owed: true }, TODAY), "ยาค้าง งวด 2/3 · 22 ธ.ค.");
  assert.equal(noticeText(notice, "2026-12-23"), "งวด 2/3 · เลยกำหนด 22 ธ.ค.");
  // an unbooked plan's date is not an appointment: never shown as one, even when it has passed
  assert.equal(noticeText({ ...notice, status: "draft" }, "2026-12-23"), "งวด 2/3 · ยังไม่ได้ลงนัด");
  assert.equal(noticeText({ ...notice, status: "verified" }, TODAY), "งวด 2/3 · ยังไม่ได้ลงนัด");
  assert.equal(noticeText({ ...notice, status: "booking" }, TODAY), "งวด 2/3 · ยังไม่รู้ผลลงนัด");
});

test("groupRows: every row lands in exactly one group", () => {
  const row = (planId: number, due: string, status: "draft" | "verified" | "booking" | "booked" | "completed" = "booked") =>
    ({ ...notice, planId, due, status, hn: "0001234", lastContact: null });
  const rows = [
    row(1, "2026-12-21"), row(2, "2026-12-20", "draft"), row(3, TODAY), row(4, "2026-12-29"),
    row(5, "2026-12-30", "verified"), row(6, TODAY, "booking"), row(7, "2027-03-01"), row(8, "2026-12-21", "completed"),
  ];
  const g = groupRows({ today: TODAY, rows });
  const ids = (list: { planId: number }[]) => list.map((r) => r.planId);
  assert.deepEqual([ids(g.overdue), ids(g.today), ids(g.upcoming), ids(g.unbooked)], [[1, 8], [3], [4, 7], [2, 5, 6]]);
  assert.equal(Object.values(g).flat().length, rows.length);
});

test("pastText", () => {
  assert.equal(pastText({ name: "ยา A", round: 1, date: "2026-11-30", recorded: 36, now: 90 }), "ยา A: งวดที่ 1 (จ. 30 พ.ย. 69) บันทึกไว้ 36 ตอนนี้ใน HOSxP เป็น 90");
});

test("dayDifference, dayAfter", () => {
  assert.equal(dayAfter("2026-12-31"), "2027-01-01");
  assert.equal(dayDifference("2026-12-19", TODAY), "เร็วกว่านัด 3 วัน");
  assert.equal(dayDifference("2027-01-01", TODAY), "เลยนัด 10 วัน");
  assert.equal(dayDifference(TODAY, TODAY), null);
});

const item = { id: "a", name: "ยา A", units: "เม็ด", usage: "", total: 120, given: 36, suggested: 42, ordered: 42, recorded: null, usageNow: null, problem: null, otherDoctor: false };

test("a record that HOSxP no longer matches, and a changed label text", () => {
  assert.equal(changedAfterSave(item), false); // nothing saved
  assert.equal(changedAfterSave({ ...item, recorded: 42 }), false);
  assert.equal(changedAfterSave({ ...item, recorded: 30 }), true);
  assert.equal(changedAfterSave({ ...item, recorded: 42, ordered: 0 }), true); // removed from HOSxP
  assert.equal(changedAfterSave({ ...item, recorded: 0, ordered: 42 }), true); // ordered after saving
  assert.equal(changedAfterSave({ ...item, recorded: 0, ordered: 0 }), false);
  assert.equal(usageChanged([item, { ...item, usageNow: "ครั้งละ 2 เม็ด" }]).length, 1);
  assert.equal(usageChanged([{ ...item, usageNow: "ครั้งละ 2 เม็ด", ordered: 0 }]).length, 0);
});

test("warnings and the drugs to confirm before a round is closed", () => {
  assert.deepEqual(dueWarnings(item), []);
  assert.deepEqual(dueWarnings({ ...item, ordered: 30, otherDoctor: true }), ["น้อยกว่าที่แนะนำ 12", "แพทย์ผู้สั่งไม่ใช่คนเดียวกับแผน"]);
  assert.deepEqual(dueWarnings({ ...item, ordered: 50 }), ["มากกว่าที่แนะนำ 8"]);
  assert.deepEqual(dueWarnings({ ...item, ordered: 0 }), ["ยังไม่ได้สั่งใน HOSxP"]);
  const done = { ...item, given: 120, suggested: 0, ordered: 0 }; // all given already: nothing to order
  assert.deepEqual(dueWarnings(done), []);

  const names = (patch: Partial<typeof item>) => belowSuggestion([{ ...item, ...patch }]).length;
  assert.equal(names({}), 0);
  assert.equal(names({ ordered: 50 }), 0);
  assert.equal(names({ ordered: 41 }), 1);
  assert.equal(names({ ordered: 0 }), 1);
  assert.equal(names({ suggested: 0, ordered: 0 }), 1); // some is left but not ordered: still named
  assert.equal(belowSuggestion([done]).length, 0);
});
