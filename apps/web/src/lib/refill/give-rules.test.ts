// Run: node --test --experimental-strip-types apps/web/src/lib/refill/give-rules.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedQty, checkOrder, newestLock, recordsFor, type Give, type OrderLine } from "./give-rules.ts";

test("recordsFor: only the latest visit may change its record", () => {
  const give = (id: number, vn: string, date: string): Give => ({ id, vn, date, round: 2, nextDue: null, qty: {} });
  const [a, b] = [give(1, "V2", "2026-12-15"), give(2, "V3", "2026-12-18")];
  assert.deepEqual(recordsFor({ vn: "V3", start: "2026-12-18" }, [a, b]), { own: b, before: [a] });
  assert.deepEqual(recordsFor({ vn: "V4", start: "2026-12-18" }, [a, b]), { own: null, before: [a, b] });
  assert.equal(recordsFor({ vn: "V2", start: "2026-12-15" }, [a, b]), null); // V3 is newer
  assert.equal(recordsFor({ vn: "V1", start: "2026-12-17" }, [a, b]), null); // V3 is dated after it
  assert.equal(recordsFor({ vn: "V2", start: "2026-12-15" }, [a, give(2, "V1", "2026-12-15")]), null); // same day, saved later
});

test("newestLock: the visit opened last, or null when that is not certain", () => {
  const [a, b, c] = [{ lockedAt: "2026-12-01 09:44:37" }, { lockedAt: "2026-12-01 09:47:47" }, { lockedAt: "2026-11-30 23:59:59" }];
  assert.equal(newestLock([a, b, c]), b);
  assert.equal(newestLock([c, b, a]), b);
  assert.equal(newestLock([]), null);
  const only = { lockedAt: null };
  assert.equal(newestLock([only]), only); // a single lock needs no time
  assert.equal(newestLock([b, { ...b }]), null); // the same second
  assert.equal(newestLock([a, b, { lockedAt: null }]), null); // an unknown time could be the newest
});

test("changedQty: ordered or dispensed differs from the record", () => {
  assert.equal(changedQty([{ qty: 36, dispenseQty: 36 }], 36), null);
  assert.equal(changedQty([{ qty: 20, dispenseQty: null }, { qty: 5, dispenseQty: 5 }], 25), null);
  assert.equal(changedQty([{ qty: 90, dispenseQty: 90 }], 36), 90);
  assert.equal(changedQty([{ qty: 36, dispenseQty: 30 }], 36), 30); // only the dispensing row was changed
  assert.equal(changedQty([], 36), 0); // removed
  assert.equal(changedQty([], 0), null); // not given then, not ordered now
  assert.equal(changedQty([{ qty: 10, dispenseQty: 10 }], 0), 10); // ordered afterwards
});

test("checkOrder: usage, special usage, dispensing quantity and doctor", () => {
  const line: OrderLine = { usageCode: "1", spUse: null, usage: "ครั้งละ  1 เม็ด", qty: 20, dispenseQty: 20, doctor: "D1" };
  const planned = { usageCode: "1", usage: "ครั้งละ 1 เม็ด", doctor: "D1" };
  const check = (patch: Partial<OrderLine>, plan = {}) => checkOrder({ ...planned, ...plan }, [line, { ...line, ...patch }]);
  assert.deepEqual(check({ qty: 5, dispenseQty: null }), { ordered: 25, usageNow: null, problem: null, otherDoctor: false });
  assert.match(check({ usageCode: "2" }).problem!, /วิธีใช้/);
  assert.match(check({ spUse: "9" }).problem!, /วิธีใช้/);
  assert.match(check({ dispenseQty: 19 }).problem!, /จำนวนสั่งกับจำนวนจ่าย/);
  assert.equal(check({}, { usageCode: null }).problem, null); // no code in the plan: the texts are compared
  assert.match(check({ usage: "ครั้งละ 2 เม็ด" }, { usageCode: null }).problem!, /วิธีใช้/);
  assert.match(check({ usage: "" }, { usageCode: null, usage: "" }).problem!, /วิธีใช้/); // unknown is not the same
  assert.equal(check({ doctor: "D2" }).otherDoctor, true);
  assert.equal(check({ doctor: null }).otherDoctor, false);
  assert.equal(check({ doctor: "D2" }, { doctor: undefined }).otherDoctor, false);
  assert.deepEqual(checkOrder(planned, []), { ordered: 0, usageNow: null, problem: null, otherDoctor: false });
  // the same code with another label text is a warning; spaces do not count, and another code is already refused
  assert.equal(check({ usage: "ครั้งละ   1เม็ด" }).usageNow, null);
  assert.equal(check({ usage: "ครั้งละ  2 เม็ด" }).usageNow, "ครั้งละ 2 เม็ด");
  assert.equal(check({ usage: "ครั้งละ 2 เม็ด" }).problem, null);
  assert.equal(check({ usage: "ครั้งละ 2 เม็ด", usageCode: "2" }).usageNow, null);
  assert.equal(check({ usage: "" }).usageNow, null);
});
