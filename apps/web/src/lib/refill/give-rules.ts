/**
 * Matching an open visit with a plan: which records it may change, and what its HOSxP order counts for. No imports,
 * so the tests load this file directly. The other rules are in packages/shared/src/refill.ts.
 */

/** What one visit gave. `qty` is by refill_plan_items.id; `id` grows in the order the records were saved. */
export type Give = { id: number; vn: string; date: string; round: number; nextDue: string | null; qty: Record<string, number> };

/** A drug order line of the open visit in HOSxP, as the rules need it. */
export type OrderLine = {
  usageCode: string | null;
  /** a special usage (sp_use) replaces the usage code */
  spUse: string | null;
  usage: string;
  /** opitemrece.qty and opi_dispense.qty (null = no dispensing row) */
  qty: number;
  dispenseQty: number | null;
  doctor: string | null;
};

/**
 * The visit HOSxP opened last. It sets lock_date_time at every opening, also when an old lock was left behind (seen on
 * hosxp_train while switching visits, version 4.68). Null = cannot tell which.
 */
export function newestLock<T extends { lockedAt: string | null }>(locks: T[]): T | null {
  if (locks.length < 2) return locks[0] ?? null;
  const [a, b] = [...locks].sort((x, y) => (y.lockedAt ?? "").localeCompare(x.lockedAt ?? ""));
  return locks.every((l) => l.lockedAt) && a.lockedAt !== b.lockedAt ? a : null;
}

export const usageText = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/**
 * This visit's own record (null = none yet) and the records before it. Null when a record is newer than this visit's
 * or dated after this visit: an old visit must not rewrite history.
 */
export function recordsFor(visit: { vn: string; start: string }, gives: Give[]): { own: Give | null; before: Give[] } | null {
  const own = gives.find((g) => g.vn === visit.vn) ?? null;
  const before = gives.filter((g) => g !== own);
  return before.some((g) => g.date > visit.start || (own && g.id > own.id)) ? null : { own, before };
}

/** What HOSxP now has for one drug in an earlier visit (ordered or dispensed), when that is not `recorded`; null = the same. */
export function changedQty(lines: Pick<OrderLine, "qty" | "dispenseQty">[], recorded: number): number | null {
  const ordered = lines.reduce((sum, l) => sum + l.qty, 0);
  const dispensed = lines.reduce((sum, l) => sum + (l.dispenseQty ?? l.qty), 0);
  return [ordered, dispensed].find((q) => q !== recorded) ?? null;
}

/** Label texts are compared without spaces: HOSxP pads them ("ครั้งละ     1     เม็ด"). */
const packed = (text: string | null) => (text ?? "").replace(/\s+/g, "");

/** What this visit's lines of one plan drug count for. A usage nobody can read (no code and no text) never matches. */
export function checkOrder(planned: { usageCode: string | null; usage: string; doctor?: string }, lines: OrderLine[]) {
  const text = usageText(planned.usage);
  const sameUsage = (l: OrderLine) =>
    !l.spUse && (planned.usageCode ? l.usageCode === planned.usageCode : text !== "" && usageText(l.usage) === text);
  const otherText = lines.find((l) => packed(l.usage) && packed(planned.usage) && packed(l.usage) !== packed(planned.usage));
  return {
    // a usage code can stay the same while somebody edits the label text of one order
    usageNow: lines.every(sameUsage) && otherText ? usageText(otherText.usage) : null,
    ordered: lines.reduce((sum, l) => sum + l.qty, 0),
    problem: !lines.every(sameUsage)
      ? "วิธีใช้ไม่ตรงกับแผน ให้ส่งกลับแพทย์"
      : lines.some((l) => l.dispenseQty !== null && l.dispenseQty !== l.qty)
        ? "จำนวนสั่งกับจำนวนจ่ายใน HOSxP ไม่ตรงกัน กดบันทึกใน HOSxP แล้วลองใหม่"
        : null,
    otherDoctor: lines.some((l) => !!planned.doctor && !!l.doctor && l.doctor !== planned.doctor),
  };
}
