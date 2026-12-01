/** Refill texts and rules shared by the top bar and the refill panels. No React or Electron, so the tests load it directly. */
import { daysBetween, weekdayOf, type RefillDue, type RefillList, type RefillNotice } from "@bkh/shared";
import { thaiDate, thaiDay } from "./dates";

export const WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
export const dayLabel = (ymd: string) => `${WEEKDAYS[weekdayOf(ymd)]} ${thaiDate(ymd)}`;
export const visitLabel = (date: string, time: string | null) => `${dayLabel(date)}${time ? ` เวลา ${time}` : ""}`;

/** Why the plan's dates are not (surely) in HOSxP; null = booked. */
export const unbooked = (status: RefillNotice["status"]) =>
  status === "draft" || status === "verified" ? "ยังไม่ได้ลงนัด" : status === "booking" ? "ยังไม่รู้ผลลงนัด" : null;

/** Short text for the top bar: "งวด 2/3 · 22 ธ.ค.", "ยาค้าง งวด 2/3 · เลยกำหนด 22 ธ.ค.", "งวด 2/3 · ยังไม่ได้ลงนัด". */
export function noticeText(n: RefillNotice, today: string): string {
  const when = unbooked(n.status) ?? `${n.due < today ? "เลยกำหนด " : ""}${thaiDay(n.due)}`;
  return `${n.owed ? "ยาค้าง " : ""}งวด ${n.round}/${n.rounds} · ${when}`;
}

/** The due list's groups. Every row is in exactly one of them. */
export function groupRows({ today, rows }: Pick<RefillList, "today" | "rows">) {
  const booked = rows.filter((r) => !unbooked(r.status));
  return {
    overdue: booked.filter((r) => r.due < today),
    today: booked.filter((r) => r.due === today),
    upcoming: booked.filter((r) => r.due > today),
    unbooked: rows.filter((r) => unbooked(r.status)),
  };
}

/** "เร็วกว่านัด 3 วัน" / "เลยนัด 2 วัน"; null on the day itself. */
export function dayDifference(today: string, due: string): string | null {
  const days = daysBetween(today, due);
  return days > 0 ? `เร็วกว่านัด ${days} วัน` : days < 0 ? `เลยนัด ${-days} วัน` : null;
}

export const dayAfter = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type DueItem =RefillDue["items"][number];

/** One earlier visit whose quantity in HOSxP was changed after we counted it. */
export const pastText = (p: RefillDue["past"][number]) =>
  `${p.name}: งวดที่ ${p.round} (${dayLabel(p.date)}) บันทึกไว้ ${p.recorded} ตอนนี้ใน HOSxP เป็น ${p.now}`;

/** Warnings of one drug: the pharmacist may go on. */
export function dueWarnings(i: DueItem): string[] {
  const out: string[] = [];
  if (i.ordered === 0) {
    if (i.given < i.total) out.push("ยังไม่ได้สั่งใน HOSxP");
  } else if (i.ordered !== i.suggested) {
    out.push(`${i.ordered > i.suggested ? "มากกว่า" : "น้อยกว่า"}ที่แนะนำ ${Math.abs(i.ordered - i.suggested)}`);
  }
  if (i.otherDoctor) out.push("แพทย์ผู้สั่งไม่ใช่คนเดียวกับแผน");
  return out;
}

/** HOSxP was changed after this visit's record was saved: the record is not what HOSxP has now. */
export const changedAfterSave = (i: DueItem) => i.recorded !== null && i.recorded !== i.ordered;

/** Drugs to confirm by name before any save: their label text is not the plan's. */
export const usageChanged = (items: DueItem[]) => items.filter((i) => i.ordered > 0 && i.usageNow !== null);

/** Drugs to confirm by name before the round is closed: some is left, but not ordered or less than suggested. */
export const belowSuggestion = (items: DueItem[]) => items.filter((i) => i.given < i.total && (i.ordered === 0 || i.ordered < i.suggested));
