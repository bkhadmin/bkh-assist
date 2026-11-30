/**
 * Books a refill plan's appointments in HOSxP (table oapp). Pharmacy staff cannot book on a HOSxP screen, so this is
 * the one thing we write there. Learned from HOSxP itself on hosxp_train, 2026-11-30 (booking, moving, cancelling):
 * - a booking writes one oapp row (and HOSxP's own user log, which we leave alone)
 * - numbers come from get_serialnumber('oapp_id') before the save; an unused number is a normal gap. Never MAX + 1:
 *   a nurse's open screen may already hold that number
 * - new rows have status 1, ext_ref_id 0, opd_queue_slot_id 0, an '', and hos_guid '{UPPERCASE-UUID}'
 *
 * No imports, so the tests load this file directly. The connection and its limits are in his-writer.ts.
 */

/** A refusal the pharmacist must see: `messages` are Thai and shown as is. */
export class RefillError extends Error {
  readonly status: number;
  readonly code: string;
  readonly messages: string[];
  constructor(status: number, code: string, messages: string[]) {
    super(code);
    this.status = status;
    this.code = code;
    this.messages = messages;
  }
}

/** COMMIT was sent but not confirmed: the rows may or may not be there. Look them up by hos_guid before trying again. */
export class CommitUnknown extends Error {}

/** One HOSxP session that may write. `run` returns the number of rows changed. */
export type HisWriter = {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<number>;
};

/** Run on every writing session, in this order, before anything else. */
export const WRITER_SESSION = [
  "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci", // HOSxP's init_connect forces tis620
  // strict: a value that does not fit (or a character tis620 lacks) must fail instead of being cut or changed
  "SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION', SESSION autocommit = 1",
  "SET SESSION max_statement_time = 5, SESSION innodb_lock_wait_timeout = 5, SESSION lock_wait_timeout = 5",
  "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED", // get_serialnumber sets the same
];

export type Booking = {
  vn: string;
  hn: string;
  /** HOSxP login that books (oapp.app_user) */
  staff: string;
  /** the nurse's appointment with the doctor: the template, and still on `end` */
  appointmentId: number;
  end: string;
  /** rounds in the whole plan, for the note */
  rounds: number;
  /** rounds 2..N, each with the hos_guid saved in our DB before anything is written */
  refills: { round: number; date: string; guid: string }[];
};

/** What the patient may see (หมอพร้อม, SMS): no drug names. tis620 characters only, like the column. */
export const refillNote = (round: number, rounds: number) => `นัดรับยาต่อเนื่อง (refill) งวด ${round}/${rounds} ติดต่อห้องยา`;

/**
 * Copies the nurse's appointment inside the database, so clinic, doctor, times and Thai text stay exactly as they are,
 * and only while it still waits on the planned date. Labs, x-rays, procedures and the reason (app_cause) are not copied.
 */
export const INSERT_REFILL = `INSERT INTO oapp (oapp_id, hn, vn, vstdate, nextdate, nexttime, nexttime_end, clinic, depcode,
    doctor, spclty, app_user, app_cause, contact_point, note, an, hos_guid, update_datetime, oapp_status_id,
    opd_queue_slot_id, ext_ref_id)
  SELECT ?, hn, vn, vstdate, ?, nexttime, nexttime_end, clinic, depcode,
    doctor, spclty, ?, NULL, contact_point, ?, '', ?, NOW(), 1, 0, 0
  FROM oapp
  WHERE oapp_id = ? AND vn = ? AND hn = ? AND oapp_status_id = 1 AND nextdate = ?`;

const byGuid = (n: number) => `SELECT oapp_id AS id, hn, vn, DATE_FORMAT(nextdate, '%Y-%m-%d') AS date, note, app_user AS staff,
    hos_guid AS guid, oapp_status_id AS status
  FROM oapp WHERE hos_guid IN (${Array(n).fill("?").join(", ")})`;
type Row = { id: number | string; hn: string; vn: string; date: string; note: string | null; staff: string | null; guid: string; status: number | string };

/**
 * Were these refills booked by an earlier attempt? Their numbers in round order, or null when there are none. Any
 * status counts: an appointment that was moved or cancelled later must not be booked again.
 */
export async function findBooked(w: HisWriter, b: Booking): Promise<number[] | null> {
  const rows = await w.query<Row>(byGuid(b.refills.length), b.refills.map((r) => r.guid));
  if (rows.length === 0) return null;
  const ids = b.refills.map((r) => Number(rows.find((x) => x.guid === r.guid && x.vn === b.vn && x.hn === b.hn)?.id));
  if (rows.length !== b.refills.length || ids.some((id) => !id))
    throw new RefillError(409, "partly_booked", [`พบนัด refill ของแผนนี้ใน HOSxP ไม่ครบหรือไม่ตรงกับแผน (${rows.length} จาก ${b.refills.length} นัด)`, "ระบบจะไม่เพิ่มนัดให้ กรุณาแจ้งผู้ดูแลระบบ"]);
  return ids;
}

/**
 * Books every refill, or none. The numbers are taken first, outside the transaction: inside it, get_serialnumber
 * would keep its row locked until the commit and make nurses who are booking wait.
 * Throws CommitUnknown only when COMMIT was sent; on any other error nothing has been booked.
 */
export async function bookAll(w: HisWriter, b: Booking): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < b.refills.length; i++) {
    const [row] = await w.query<{ id: number | string | null }>("SELECT get_serialnumber('oapp_id') AS id");
    const id = Number(row?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || ids.includes(id)) throw new Error("get_serialnumber gave no usable number");
    ids.push(id);
  }

  let committing = false;
  await w.run("START TRANSACTION");
  try {
    for (const [i, r] of b.refills.entries()) {
      const params = [ids[i], r.date, b.staff, refillNote(r.round, b.rounds), r.guid, b.appointmentId, b.vn, b.hn, b.end];
      if ((await w.run(INSERT_REFILL, params)) !== 1)
        throw new RefillError(409, "appointment_changed", ["นัดพบแพทย์ใน HOSxP ถูกเลื่อน ยกเลิก หรือไม่พบแล้ว จึงยังไม่ได้ลงนัด refill"]);
    }
    // read back before the commit, while everything can still be undone (e.g. text changed by a character set)
    const rows = await w.query<Row>(byGuid(b.refills.length), b.refills.map((r) => r.guid));
    const same = b.refills.every((r, i) =>
      rows.some(
        (x) =>
          Number(x.id) === ids[i] && x.guid === r.guid && x.vn === b.vn && x.hn === b.hn && x.date === r.date &&
          x.note === refillNote(r.round, b.rounds) && x.staff === b.staff && Number(x.status) === 1,
      ),
    );
    if (!same || rows.length !== b.refills.length)
      throw new RefillError(502, "read_back_differs", ["ข้อมูลนัดที่อ่านกลับมาไม่ตรงกับที่สั่งบันทึก จึงยกเลิกทั้งหมด ไม่มีนัดถูกเพิ่ม กรุณาแจ้งผู้ดูแลระบบ"]);
    committing = true;
    await w.run("COMMIT");
  } catch (err) {
    if (committing) throw new CommitUnknown();
    await w.run("ROLLBACK").catch(() => {}); // if this fails, closing the connection undoes it
    throw err;
  }
  return ids;
}

/**
 * True when the account may do more than named tables and functions allow: anything on *.* (except USAGE, which is
 * "may log in") or on a whole database. Rows of the PUBLIC role are MariaDB's defaults for the test databases.
 */
export function tooBroad(grants: string[]): boolean {
  const own = grants.filter((g) => !/\sTO\s+`?PUBLIC`?\s*$/i.test(g));
  return own.length === 0 || own.some((g) => /\bWITH GRANT OPTION\b/i.test(g) || (/\sON\s+\S+\.\*\s/i.test(g) && !/^GRANT USAGE ON \*\.\*\s/i.test(g)));
}
