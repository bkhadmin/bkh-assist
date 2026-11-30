// Run: node --test --experimental-strip-types apps/web/src/lib/refill/booking.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { CommitUnknown, INSERT_REFILL, RefillError, bookAll, findBooked, refillNote, tooBroad, type Booking, type HisWriter } from "./booking.ts";

const BOOKING: Booking = {
  vn: "V1", hn: "0000001", staff: "pharm", appointmentId: 10, end: "2027-01-26", rounds: 3,
  refills: [
    { round: 2, date: "2026-12-15", guid: "{A}" },
    { round: 3, date: "2027-01-05", guid: "{B}" },
  ],
};
type Saved = { id: number; hn: string; vn: string; date: string; note: string; staff: string; guid: string; status: number };

/** A pretend HOSxP: one waiting template, a serial, and a table that only keeps rows after COMMIT. */
function fake(opts: { templateDate?: string; failOn?: RegExp; change?: (r: Saved) => void } = {}) {
  const log: string[] = [];
  const table: Saved[] = [];
  let pending: Saved[] | null = null;
  let serial = 100;
  const step = (sql: string) => {
    const name = sql.trim().split(/\s+/).slice(0, 2).join(" ");
    log.push(/get_serialnumber/.test(sql) ? "NUMBER" : name);
    if (opts.failOn?.test(sql)) throw Object.assign(new Error("lost"), { code: "ECONNRESET" });
  };
  const w: HisWriter = {
    async query<T>(sql: string, params: unknown[] = []) {
      step(sql);
      if (/get_serialnumber/.test(sql)) return [{ id: String(++serial) }] as T[];
      return [...table, ...(pending ?? [])].filter((r) => params.includes(r.guid)) as T[];
    },
    async run(sql, params = []) {
      step(sql);
      if (sql === "START TRANSACTION") pending = [];
      else if (sql === "ROLLBACK") pending = null;
      else if (sql === "COMMIT") {
        table.push(...pending!);
        pending = null;
      } else {
        assert.equal(sql, INSERT_REFILL);
        const [id, date, staff, note, guid, template, vn, hn, end] = params as [number, string, string, string, string, number, string, string, string];
        if (template !== 10 || vn !== "V1" || hn !== "0000001" || end !== (opts.templateDate ?? "2027-01-26")) return 0;
        const row = { id, hn, vn, date, note, staff, guid, status: 1 };
        opts.change?.(row);
        pending!.push(row);
        return 1;
      }
      return 0;
    },
  };
  return { w, log, table };
}
const codeOf = (code: string) => (e: unknown) => e instanceof RefillError && e.code === code;

test("bookAll: takes every number before the transaction, adds one row per refill, checks, then commits", async () => {
  const { w, log, table } = fake();
  assert.deepEqual(await bookAll(w, BOOKING), [101, 102]);
  assert.deepEqual(log, ["NUMBER", "NUMBER", "START TRANSACTION", "INSERT INTO", "INSERT INTO", "SELECT oapp_id", "COMMIT"]);
  assert.deepEqual(table.map((r) => [r.id, r.date, r.note, r.staff]), [
    [101, "2026-12-15", "นัดรับยาต่อเนื่อง (refill) งวด 2/3 ติดต่อห้องยา", "pharm"],
    [102, "2027-01-05", "นัดรับยาต่อเนื่อง (refill) งวด 3/3 ติดต่อห้องยา", "pharm"],
  ]);
});

test("bookAll: a moved or cancelled doctor's appointment books nothing", async () => {
  const { w, log, table } = fake({ templateDate: "2027-02-02" });
  await assert.rejects(bookAll(w, BOOKING), codeOf("appointment_changed"));
  assert.equal(log.at(-1), "ROLLBACK");
  assert.deepEqual(table, []);
});

test("bookAll: undoes everything when a row reads back differently or the second insert fails", async () => {
  for (const change of [
    (r: Saved) => void (r.note = r.note.replace("งวด", "????")),
    (r: Saved) => void (r.staff = "someone"),
    (r: Saved) => void (r.date = "2026-12-16"),
  ]) {
    const { w, log, table } = fake({ change });
    await assert.rejects(bookAll(w, BOOKING), codeOf("read_back_differs"));
    assert.equal(log.at(-1), "ROLLBACK");
    assert.deepEqual(table, []);
  }
  let inserts = 0;
  const { w, table } = fake({ change: () => { if (++inserts === 2) throw new Error("duplicate key"); } });
  await assert.rejects(bookAll(w, BOOKING), /duplicate key/);
  assert.deepEqual(table, []);
});

test("bookAll: only a COMMIT without an answer is unknown; the failed number call never opens a transaction", async () => {
  const commit = fake({ failOn: /^COMMIT$/ });
  await assert.rejects(bookAll(commit.w, BOOKING), (e) => e instanceof CommitUnknown);
  assert.ok(!commit.log.includes("ROLLBACK"), "a rollback after COMMIT would hide what happened");
  const insert = fake({ failOn: /^INSERT/ });
  await assert.rejects(bookAll(insert.w, BOOKING), (e) => !(e instanceof CommitUnknown));
  const number = fake({ failOn: /get_serialnumber/ });
  await assert.rejects(bookAll(number.w, BOOKING), (e) => !(e instanceof CommitUnknown));
  assert.deepEqual(number.log, ["NUMBER"]);
});

test("findBooked: none, all (in round order, even after a move or cancel), or a refusal", async () => {
  const { w, table } = fake();
  assert.equal(await findBooked(w, BOOKING), null);
  await bookAll(w, BOOKING);
  table.reverse();
  table[0].status = 4;
  table[1].date = "2026-12-29";
  assert.deepEqual(await findBooked(w, BOOKING), [101, 102]);
  table[0].hn = "0000002";
  await assert.rejects(findBooked(w, BOOKING), codeOf("partly_booked"));
  table.shift();
  await assert.rejects(findBooked(w, BOOKING), codeOf("partly_booked"));
});

test("the insert copies the template only while it waits on the planned date, and never its labs or reason", () => {
  const [target, source] = INSERT_REFILL.split(/\bSELECT\b/);
  const columns = /\(([^)]*)\)/.exec(target)![1].split(",").map((c) => c.trim());
  const values = source.split(/\bFROM\b/)[0].split(",").map((v) => v.trim());
  assert.equal(columns.length, 21);
  assert.equal(values.length, 21);
  assert.equal(values[columns.indexOf("app_cause")], "NULL");
  for (const c of ["hn", "vn", "vstdate", "nexttime", "nexttime_end", "clinic", "depcode", "doctor", "spclty", "contact_point"])
    assert.equal(values[columns.indexOf(c)], c);
  for (const c of ["is_refill", "lab_list_text", "xray_list_text", "perform_text"]) assert.ok(!columns.includes(c));
  assert.match(source, /oapp_status_id = 1 AND nextdate = \?$/);
  // ASCII or Thai only: the column is tis620
  assert.match(refillNote(2, 5), /^[\x20-\x7eก-ฺ฿-๛]+$/);
});

test("tooBroad: only rights on named tables and functions pass", () => {
  const ok = [
    "GRANT USAGE ON *.* TO `refill_writer`@`10.10.10.159` IDENTIFIED BY PASSWORD '*X' WITH MAX_USER_CONNECTIONS 3",
    "GRANT SELECT (`vn`), INSERT (`oapp_id`) ON `hosxp_train`.`oapp` TO `refill_writer`@`10.10.10.159`",
    "GRANT EXECUTE ON FUNCTION `hosxp_train`.`get_serialnumber` TO `refill_writer`@`10.10.10.159`",
    "GRANT SELECT, INSERT ON `test`.* TO PUBLIC",
  ];
  assert.equal(tooBroad(ok), false);
  for (const bad of [
    "GRANT ALL PRIVILEGES ON *.* TO `refill_writer`@`%` WITH GRANT OPTION",
    "GRANT SELECT ON *.* TO `refill_writer`@`%`",
    "GRANT INSERT ON `bkhosxp`.* TO `refill_writer`@`%`",
    "GRANT USAGE ON *.* TO `refill_writer`@`%` WITH GRANT OPTION",
  ])
    assert.equal(tooBroad([...ok, bad]), true, bad);
  assert.equal(tooBroad([]), true);
});
