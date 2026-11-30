import "server-only";
import {
  REFILL_MODULE, daysBetween,
  type RefillContactRequest, type RefillList, type RefillNotice, type RefillNotices,
} from "@bkh/shared";
import { assistExecute, assistQuery } from "@/lib/assist";
import type { HasModule } from "./access";
import { RefillError } from "./booking";
import { his } from "./his-reader";
import { leftOf, nextOf, planChanged, readPlans, type StoredPlan } from "./plans";
import { LAST_LOGIN } from "./sql";

/** The plan's next refill and the drugs left; nothing when everything has been given. */
function noticesOf(p: StoredPlan): RefillNotice[] {
  const next = nextOf(p, p.gives);
  if (!next) return [];
  const { id, status, start, end, dates } = p.plan;
  const items = p.drugs.map((d) => ({ name: d.item.name, units: d.item.units, left: leftOf(d, p.gives) })).filter((i) => i.left > 0);
  return [{ planId: id, status, ...next, rounds: dates.length, start, end, items }];
}

/** The plans come in id order and sorting keeps it for equal dates. */
const byDue = (a: RefillNotice, b: RefillNotice) => daysBetween(b.due, a.due);

const SHOWN: Record<RefillNotices["level"], RefillNotice["status"][]> = {
  pharmacy: ["draft", "verified", "booking", "booked"],
  doctor: ["verified", "booking", "booked"],
  basic: ["booked"],
  none: [],
};

/** For every patient shown on every PC: never reads HOSxP, and is one index lookup when the patient has no plan. */
export async function refillNotices(hn: string, has: HasModule): Promise<RefillNotices> {
  const level = has(REFILL_MODULE) ? "pharmacy" : has("Doctorcheck") ? "doctor" : has("OPDVisitcheck") ? "basic" : "none";
  if (level === "none") return { hn, level, notices: [] };
  const plans = await readPlans(assistQuery, "p.hn = $1 AND p.status = ANY($2::text[])", [hn, SHOWN[level]]);
  const notices = plans.flatMap(noticesOf).sort(byDue);
  return { hn, level, notices: level === "basic" ? notices.map((n) => ({ ...n, items: [] })) : notices };
}

// shortcut: reads every unfinished plan (the next date is worked out in code); narrow it by date in SQL when thousands are open
export async function refillList(): Promise<RefillList> {
  const [[{ today, notifyDays }], plans] = await Promise.all([
    assistQuery<{ today: string; notifyDays: number }>(
      `SELECT CURRENT_DATE AS today, COALESCE((SELECT notify_days FROM refill_settings), 7) AS "notifyDays"`,
    ),
    readPlans(assistQuery, "p.status NOT IN ('completed', 'cancelled')", []),
  ]);
  const rows = plans
    .flatMap((p) => noticesOf(p).map((n) => ({ ...n, hn: p.hn })))
    .filter((n) => (n.status === "booked" ? daysBetween(today, n.due) <= notifyDays : n.start < today))
    .sort(byDue);
  const contacts = rows.length
    ? await assistQuery<NonNullable<RefillList["rows"][number]["lastContact"]> & { planId: string }>(
        `SELECT DISTINCT ON (plan_id) plan_id AS "planId", to_char(created_at, 'YYYY-MM-DD HH24:MI') AS at, result, note,
           created_by AS by
         FROM refill_contacts WHERE plan_id = ANY($1::bigint[]) ORDER BY plan_id, id DESC`,
        [rows.map((r) => r.planId)],
      )
    : [];
  const last = new Map(contacts.map(({ planId, ...contact }) => [Number(planId), contact]));
  return { today, notifyDays, rows: rows.map((r) => ({ ...r, lastContact: last.get(r.planId) ?? null })) };
}

/** Saves a call to the patient, in the name of the HOSxP user of that PC. */
export async function addContact(req: RefillContactRequest, machineId: number): Promise<RefillList> {
  const [login] = await his<{ staff: string }>(LAST_LOGIN, [req.machine]);
  if (!login) throw new RefillError(409, "staff_unknown", ["ไม่พบผู้ใช้ HOSxP ของเครื่องนี้ในวันนี้ กรุณาเข้า HOSxP ก่อนบันทึกการโทร"]);
  const { rowCount } = await assistExecute(
    `INSERT INTO refill_contacts (plan_id, result, note, machine_id, created_by)
     SELECT id, $2, $3, $4, $5 FROM refill_plans WHERE id = $1 AND status NOT IN ('completed', 'cancelled')`,
    [req.planId, req.result, req.note, machineId, login.staff],
  );
  if (rowCount !== 1) throw planChanged();
  return refillList();
}
