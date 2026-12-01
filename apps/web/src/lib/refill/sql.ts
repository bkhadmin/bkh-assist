/**
 * HOSxP queries of the refill panel (read only). Proven on bkhosxp 2026-11-30 with a visit open in HOSxP; see each note.
 * Never selects patient names or CID.
 */

/**
 * The OPD visit of this HN that HOSxP has open on this PC. vn_lock names the PC and login; `online` = onlineuser agrees
 * (vn_lock and onlineuser matched for 33 of 33 locks). EXPLAIN: ref vn_lock.lock_computer, eq_ref ovst, ref onlineuser.
 */
export const OPEN_VISIT = `SELECT l.vn, l.lock_staff AS staff, o.vstdate AS start,
    EXISTS (SELECT 1 FROM onlineuser u WHERE u.computername = l.lock_computer AND u.kskloginname = l.lock_staff) AS online
  FROM vn_lock l JOIN ovst o ON o.vn = l.vn
  WHERE l.lock_computer = ? AND o.hn = ? AND COALESCE(o.an, '') = ''`;

/**
 * OPEN_VISIT with the visit's time and when it was locked, for newestLock. Not for the master: the live booking account
 * may not read these columns. Same EXPLAIN as OPEN_VISIT.
 */
export const OPEN_VISITS = `SELECT l.vn, l.lock_staff AS staff, o.vstdate AS start, TIME_FORMAT(o.vsttime, '%H:%i') AS time,
    l.lock_date_time AS lockedAt,
    EXISTS (SELECT 1 FROM onlineuser u WHERE u.computername = l.lock_computer AND u.kskloginname = l.lock_staff) AS online
  FROM vn_lock l JOIN ovst o ON o.vn = l.vn
  WHERE l.lock_computer = ? AND o.hn = ? AND COALESCE(o.an, '') = ''`;

/**
 * Drug lines of a visit, with the usage text the patient gets and the codes a daily amount can come from. The dispensing
 * row (opi_dispense, same hos_guid) wins over the usage code's defaults. EXPLAIN: ref opitemrece.vn, the rest by key.
 */
export const DRUG_LINES = `SELECT o.hos_guid AS id, o.icode, o.qty, d.qty AS dispenseQty, i.name, i.strength, i.units,
    o.drugusage AS usageCode, o.sp_use AS spUse, o.doctor,
    CONCAT_WS(' ', COALESCE(NULLIF(d.usage_line1, ''), u.name1), COALESCE(NULLIF(d.usage_line2, ''), u.name2),
      COALESCE(NULLIF(d.usage_line3, ''), u.name3)) AS howto,
    IF(d.dose > 0 AND d.frequency_code <> '', d.dose, u.opi_dose) AS dose,
    IF(d.dose > 0 AND d.frequency_code <> '', d.frequency_code, u.opi_frequency_code) AS frequency
  FROM opitemrece o
  JOIN drugitems i ON i.icode = o.icode
  LEFT JOIN drugusage u ON u.drugusage = o.drugusage
  LEFT JOIN opi_dispense d ON d.hos_guid = o.hos_guid
  WHERE o.vn = ? AND o.qty > 0
  ORDER BY o.item_no, o.icode`;

/** Doctors of earlier order lines, by hos_guid. EXPLAIN: range on opitemrece's primary key (hos_guid), also with 100 ids. */
export const ORDER_DOCTORS = (n: number) =>
  `SELECT hos_guid AS id, doctor FROM opitemrece WHERE hos_guid IN (${Array(n).fill("?").join(", ")})`;

/** Only the quantities of DRUG_LINES, read again on the master right before booking (a replica may be behind). */
export const DRUG_QTY = `SELECT o.hos_guid AS id, o.qty, d.qty AS dispenseQty
  FROM opitemrece o LEFT JOIN opi_dispense d ON d.hos_guid = o.hos_guid
  WHERE o.vn = ?`;

/** Appointments made in this visit and still waiting (status 1) after the visit day. EXPLAIN: ref oapp.ix_vn. */
export const APPOINTMENTS = `SELECT a.oapp_id AS id, a.nextdate AS date, TIME_FORMAT(a.nexttime, '%H:%i') AS time,
    a.clinic AS clinicCode, c.name AS clinic, a.doctor
  FROM oapp a LEFT JOIN clinic c ON c.clinic = a.clinic
  WHERE a.vn = ? AND a.oapp_status_id = 1 AND a.nextdate > ?
  ORDER BY a.nextdate, a.oapp_id`;

/** Weekdays of a clinic's appointments in the 180 days before the visit, and how many are this doctor's. EXPLAIN: range oapp.ix_nextdate, ~0.3 s. */
export const CLINIC_DAYS = `SELECT DAYOFWEEK(nextdate) - 1 AS dow, COUNT(*) AS total, SUM(doctor = ?) AS byDoctor
  FROM oapp
  WHERE clinic = ? AND nextdate BETWEEN ? - INTERVAL 180 DAY AND ? AND oapp_status_id <> 4
  GROUP BY dow`;

/** HOSxP's holiday table includes every Saturday and Sunday. The last day counts: owed drugs may be picked up on it. */
export const HOLIDAYS = "SELECT holiday_date AS date FROM holiday WHERE holiday_date > ? AND holiday_date <= ? ORDER BY holiday_date";
export const HOLIDAYS_UNTIL = "SELECT MAX(holiday_date) AS date FROM holiday";

/** The latest HOSxP login on a PC today: who calls a patient, as no visit is open then. EXPLAIN: ref onlineuser.computername (case-insensitive). */
export const LAST_LOGIN = `SELECT kskloginname AS staff FROM onlineuser
  WHERE computername = ? AND ksklogintime >= CURDATE() AND kskloginname <> ''
  ORDER BY ksklogintime DESC LIMIT 1`;
