import "server-only";
import { nextRefill, type RefillPlan } from "@bkh/shared";
import { RefillError } from "./booking";
import type { Give } from "./give-rules";
import type { Query } from "./his-reader";

export type PlanItem = RefillPlan["items"][number];
/** A drug of a plan. Its icode, usage code and our own id stay on the server. */
export type PlanDrug = { itemId: number; icode: string; usageCode: string | null; item: PlanItem };
/** A plan with everything the rules need. `gives` are in the order they were saved. */
export type StoredPlan = { hn: string; vn: string; plan: RefillPlan; drugs: PlanDrug[]; gives: Give[] };

/**
 * The plans that match `where` (fixed SQL on refill_plans p), in one query. Every inner SELECT uses an index and runs
 * only for a plan that matches, so a patient without one costs a single index lookup.
 */
export async function readPlans(query: Query, where: string, params: unknown[]): Promise<StoredPlan[]> {
  const rows = await query<Omit<RefillPlan, "id" | "items"> & Omit<StoredPlan, "plan"> & { id: string }>(
    `SELECT p.id, p.hn, p.vn, p.status, p.start_date AS start, p.end_date AS "end", p.created_by AS "createdBy",
       p.booked_db AS "bookedDb",
       ARRAY(SELECT due_date::text FROM refill_rounds WHERE plan_id = p.id ORDER BY round_no) AS dates,
       COALESCE((
         SELECT json_agg(json_build_object('itemId', i.id, 'icode', i.icode, 'usageCode', i.usage_code,
           'item', json_build_object('id', i.order_guid, 'name', i.drug_name, 'units', i.units, 'usage', i.usage_text,
             'total', i.total_qty, 'perDay', i.per_day,
             'qty', ARRAY(SELECT qty FROM refill_round_items WHERE item_id = i.id ORDER BY round_no))) ORDER BY i.id)
         FROM refill_plan_items i WHERE i.plan_id = p.id), '[]') AS drugs,
       COALESCE((
         SELECT json_agg(json_build_object('id', g.id, 'vn', g.vn, 'date', g.given_on, 'round', g.round_no, 'nextDue', g.next_due,
           'qty', COALESCE((SELECT json_object_agg(item_id, qty) FROM refill_give_items WHERE give_id = g.id), '{}')) ORDER BY g.id)
         FROM refill_gives g WHERE g.plan_id = p.id), '[]') AS gives
     FROM refill_plans p WHERE ${where} ORDER BY p.id`,
    params,
  );
  return rows.map(({ hn, vn, drugs, gives, id, ...plan }) => ({
    hn, vn, drugs, gives,
    plan: { ...plan, id: Number(id), items: drugs.map((d) => d.item) },
  }));
}

/** Given in round 1 (the plan's own visit) and in these records. */
export const givenOf = (d: PlanDrug, gives: Give[]) => gives.reduce((sum, g) => sum + (g.qty[d.itemId] ?? 0), d.item.qty[0]);
export const leftOf = (d: PlanDrug, gives: Give[]) => Math.max(0, d.item.total - givenOf(d, gives));
export const nextOf = ({ plan, drugs }: StoredPlan, gives: Give[]) =>
  nextRefill({ dates: plan.dates, end: plan.end, given: gives, left: drugs.reduce((sum, d) => sum + leftOf(d, gives), 0) });

/** One change at a time for this patient until the transaction ends: two PCs must not put one drug in two plans. */
export const lockPatient = (query: Query, hn: string) => query("SELECT pg_advisory_xact_lock(hashtext($1))", [`refill:${hn}`]);

/**
 * Refuses a drug that an unfinished plan of another visit has: later visits are matched by icode, so one order would
 * count for both plans. Run it after lockPatient, in the same transaction.
 */
export async function assertInNoOtherPlan(query: Query, hn: string, vn: string, drugs: { icode: string; name: string }[]) {
  const rows = await query<{ icode: string }>(
    `SELECT i.icode FROM refill_plans p JOIN refill_plan_items i ON i.plan_id = p.id
     WHERE p.hn = $1 AND p.vn <> $2 AND p.status NOT IN ('completed', 'cancelled') AND i.icode = ANY($3::text[])`,
    [hn, vn, drugs.map((d) => d.icode)],
  );
  const taken = drugs.filter((d) => rows.some((r) => r.icode === d.icode));
  if (taken.length)
    throw new RefillError(409, "drug_in_open_plan", taken.map((d) => `${d.name}: อยู่ในแผน refill อื่นของคนไข้คนนี้ที่ยังไม่จบ`));
}

export const planChanged = () => new RefillError(409, "plan_changed", ["แผนนี้เปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่"]);
