import "server-only";
import { isDeepStrictEqual } from "node:util";
import { giveProblems, suggestGive, type RefillContext, type RefillDue, type RefillRequest } from "@bkh/shared";
import type { PoolClient } from "pg";
import { assistTransaction } from "@/lib/assist";
import { RefillError } from "./booking";
import { changedQty, checkOrder, recordsFor, type OrderLine } from "./give-rules";
import type { Query } from "./his-reader";
import { assertInNoOtherPlan, givenOf, lockPatient, nextOf, planChanged, readPlans, type StoredPlan } from "./plans";

/**
 * What HOSxP shows of the open visit. `doctors`: doctor of the plans' own order lines, by hos_guid (not all are known).
 * `past`: the lines of the plans' earlier visits, by vn. One that was not read counts as 0, so it is never taken as unchanged.
 */
export type Visit = {
  vn: string;
  start: string;
  lines: (OrderLine & { icode: string })[];
  doctors: Map<string, string>;
  past: Map<string, (OrderLine & { id: string; icode: string })[]>;
};

/** What the visit gives from this plan (or gave, so it can be corrected); null = nothing to do with it. */
export function dueOf(p: StoredPlan, visit: Visit): RefillDue | null {
  const { plan } = p;
  const records = recordsFor(visit, p.gives);
  if (p.vn === visit.vn || plan.start > visit.start || !records) return null;
  const { own, before } = records;
  if (plan.status !== "booked" && !(plan.status === "completed" && own)) return null;
  const next = nextOf(p, before);
  if (!next) return null;
  const round = own?.round ?? next.round;
  return {
    plan,
    round,
    due: next.due,
    owed: next.owed,
    saved: own && { nextDue: own.nextDue },
    past: p.drugs.flatMap((d) => {
      const changes = (vn: string, round: number, date: string, recorded: number, by: "id" | "icode", key: string) => {
        const now = changedQty((visit.past.get(vn) ?? []).filter((l) => l[by] === key), recorded);
        return now === null ? [] : [{ name: d.item.name, round, date, recorded, now }];
      };
      return [
        ...changes(p.vn, 1, plan.start, d.item.qty[0], "id", d.item.id), // the split line only: the drug may be ordered twice there
        ...before.flatMap((g) => changes(g.vn, g.round, g.date, g.qty[d.itemId] ?? 0, "icode", d.icode)),
      ];
    }),
    items: p.drugs.map((d) => {
      const { id, name, units, usage, total, perDay } = d.item;
      const given = givenOf(d, before);
      return {
        id, name, units, usage, total, given,
        recorded: own && (own.qty[d.itemId] ?? 0),
        suggested: suggestGive({ start: plan.start, dates: plan.dates, round, total, given, perDay }),
        ...checkOrder({ usageCode: d.usageCode, usage, doctor: visit.doctors.get(id) }, visit.lines.filter((l) => l.icode === d.icode)),
      };
    }),
  };
}

/** What this visit gave, when a newer record no longer lets it change; null = nothing, or dueOf shows it. */
export function closedOf({ plan, drugs, gives }: StoredPlan, visit: Visit): RefillContext["closed"][number] | null {
  const own = gives.find((g) => g.vn === visit.vn);
  if (!own || recordsFor(visit, gives)) return null;
  const items = drugs.map((d) => {
    const recorded = own.qty[d.itemId] ?? 0;
    return { name: d.item.name, recorded, now: changedQty(visit.lines.filter((l) => l.icode === d.icode), recorded) ?? recorded };
  });
  return { planId: plan.id, round: own.round, rounds: plan.dates.length, items: items.filter((i) => i.recorded > 0 || i.now > 0) };
}

type GiveRequest = Extract<RefillRequest, { action: "give" | "ungive" }>;

/** The plan as it is now, held until the transaction ends, so two PCs decide one after the other. */
async function lockedDue(db: PoolClient, { hn, planId, staff }: GiveRequest, visit: Visit) {
  const query: Query = async (sql, params) => (await db.query(sql, params)).rows;
  await lockPatient(query, hn);
  await query("SELECT id FROM refill_plans WHERE id = $1 FOR UPDATE", [planId]);
  // a separate statement, so that it sees what the transaction we waited for has saved
  const [stored] = await readPlans(query, "p.id = $1 AND p.hn = $2", [planId, hn]);
  const due = stored && dueOf(stored, visit);
  if (!due) throw planChanged();
  const setStatus = async (status: "booked" | "completed") => {
    // its drugs may have been split again in a newer plan since it was completed
    if (status === "booked" && stored.plan.status === "completed")
      await assertInNoOtherPlan(query, hn, stored.vn, stored.drugs.map((d) => ({ icode: d.icode, name: d.item.name })));
    await query("UPDATE refill_plans SET status = $2 WHERE id = $1", [planId, status]);
  };
  /** `qty` by refill_plan_items.id */
  const log = (action: GiveRequest["action"], nextDue: string | null, qty: Record<string, number>, machineId: number) =>
    query(
      `INSERT INTO refill_give_log (plan_id, vn, action, round_no, next_due, items, machine_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [planId, visit.vn, action, due.round, nextDue, JSON.stringify(qty), machineId, staff],
    );
  return { query, stored, due, setStatus, log };
}

/** Records what this visit's HOSxP order gives from the plan. Saving the same visit again replaces its record. */
export async function give(
  req: Extract<GiveRequest, { action: "give" }>,
  { vn, staff, start, holidays, holidaysUntil }: RefillContext,
  visit: Visit,
  machineId: number,
) {
  await assistTransaction(async (db) => {
    const { query, stored, due, setStatus, log } = await lockedDue(db, req, visit);
    const seen = new Map(req.items.map((i) => [i.id, i]));
    if (req.items.length !== due.items.length || due.items.some((i) => seen.get(i.id)?.ordered !== i.ordered || seen.get(i.id)?.usageNow !== i.usageNow) ||
        !isDeepStrictEqual(req.past, due.past))
      throw new RefillError(409, "order_changed", ["ใบสั่งยาใน HOSxP ของ visit นี้หรือ visit ก่อนหน้าเปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่แล้วตรวจอีกครั้ง"]);
    const items = due.items.map((i, at) => ({ ...i, itemId: stored.drugs[at].itemId, left: i.total - i.given }));
    const problems = giveProblems({ today: start, end: due.plan.end, nextDue: req.nextDue, holidays, holidaysUntil, items });
    if (problems.length) throw new RefillError(422, "invalid_give", problems);

    const [{ id }] = await query<{ id: string }>(
      `INSERT INTO refill_gives (plan_id, round_no, vn, given_on, next_due, machine_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (plan_id, vn) DO UPDATE SET next_due = EXCLUDED.next_due, updated_by = EXCLUDED.created_by, updated_at = now()
       RETURNING id`,
      [req.planId, due.round, vn, start, req.nextDue, machineId, staff],
    );
    await query("DELETE FROM refill_give_items WHERE give_id = $1", [id]);
    for (const i of items.filter((i) => i.ordered > 0))
      await query("INSERT INTO refill_give_items (give_id, item_id, qty) VALUES ($1, $2, $3)", [id, i.itemId, i.ordered]);
    await log("give", req.nextDue, Object.fromEntries(items.filter((i) => i.ordered > 0).map((i) => [i.itemId, i.ordered])), machineId);
    await setStatus(items.every((i) => i.ordered >= i.left) ? "completed" : "booked");
  });
}

/** Only when the drugs are out of HOSxP's order: otherwise the patient could get the same quantity twice. */
export async function ungive(req: Extract<GiveRequest, { action: "ungive" }>, visit: Visit, machineId: number) {
  await assistTransaction(async (db) => {
    const { query, stored, due, setStatus, log } = await lockedDue(db, req, visit);
    const own = stored.gives.find((g) => g.vn === visit.vn);
    if (!due.saved || !own) throw planChanged();
    const ordered = due.items.filter((i) => i.ordered > 0);
    if (ordered.length)
      throw new RefillError(422, "still_ordered", [
        "ลบยาเหล่านี้ออกจากใบสั่งยาใน HOSxP แล้วกดบันทึกก่อน จึงจะยกเลิกการบันทึกได้",
        ...ordered.map((i) => `${i.name}: ยังสั่งอยู่ ${i.ordered}`),
      ]);
    await log("ungive", own.nextDue, own.qty, machineId);
    await query("DELETE FROM refill_gives WHERE plan_id = $1 AND vn = $2", [req.planId, visit.vn]);
    await setStatus("booked");
  });
}
