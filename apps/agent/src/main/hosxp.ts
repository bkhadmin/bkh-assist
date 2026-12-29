/**
 * Knowledge about HOSxP XE screens, learned from the PoC on 2026-11-05:
 * - the screening screen is TDoctorWorkBenchQueueManagerForm (Delphi VCL + DevExpress)
 * - the save button is a TcxButton captioned "บันทึก [F9]"; F9 does the same
 * - after saving, a confirm dialog with "ยืนยัน [F9]" appears (its F9 is NOT a new save)
 * - HN is the TcxDBTextEdit right of the TcxLabel "HN" on the same row
 * - since 4.69.12.2 (seen 2026-12-14) the patient is drawn as a picture in TPatientInformationType2Frame: no HN text at all
 */
import * as w from "./win32";
import type { Hwnd } from "./win32";

const HOSXP_EXE = /hosxp/i;
const SAVE_CAPTION = /^บันทึก/;

export const isHosxpWindow = (h: Hwnd) => !w.isNull(h) && HOSXP_EXE.test(w.processExe(w.processIdOf(h)));

export function isSaveButton(h: Hwnd): boolean {
  return /Button/.test(w.className(h)) && SAVE_CAPTION.test(w.windowText(h).trim());
}

/** Nearest ancestor that is a HOSxP screen (class ends in "Form", not the TPlaceForm helper). */
export function ownerForm(h: Hwnd): Hwnd | null {
  for (let p = h, depth = 0; !w.isNull(p) && depth < 40; p = w.parentOf(p), depth++) {
    const c = w.className(p);
    if (c.endsWith("Form") && c !== "TPlaceForm") return p;
  }
  return null;
}

/** The visible "บันทึก [F9]" button inside a top-level window, if any. */
export function findF9SaveButton(top: Hwnd): Hwnd | null {
  for (const c of w.children(top)) {
    if (!w.isVisible(c) || !/Button/.test(w.className(c))) continue;
    const t = w.windowText(c).trim();
    if (SAVE_CAPTION.test(t) && t.includes("F9")) return c;
  }
  return null;
}

const HN_LABEL = /^\s*HN\s*(\/\s*Q)?\s*[:.]?\s*$/i; // "HN", "HN/Q", "HN :", "HN."
const HN_VALUE = /^\d+$/; // digits only; leading zeros are part of the HN
/** The queue's own "HN" box is for searching; its patient screens are in TDoctorWorkBenchQueueManagerForm inside it. */
const isSearchBox = (edit: Hwnd) => {
  const form = ownerForm(edit);
  return form !== null && w.className(form) === "TDoctorWorkBenchQueueForm";
};
const hnText = (edit: Hwnd) => w.windowTextOrNull(edit, 20)?.trim() ?? null;

/**
 * The HN edit on a window: label "HN" -> closest edit on the same row to its right, holding an HN.
 * null = none, undefined = none found but HOSxP did not answer some text reads (busy).
 */
function findHnEdit(win: Hwnd): { edit: Hwnd; hn: string } | null | undefined {
  const kids = w.children(win).filter((h) => w.isVisible(h));
  let busy = false;
  let best: { edit: Hwnd; hn: string; dx: number } | null = null;
  for (const lab of kids) {
    if (!w.className(lab).includes("Label")) continue;
    const t = w.windowTextOrNull(lab);
    if (t === null) busy = true;
    if (!t || !HN_LABEL.test(t)) continue;
    const lr = w.rectOf(lab);
    for (const e of kids) {
      const c = w.className(e);
      if (!c.includes("Edit") || c.includes("Inner")) continue;
      const er = w.rectOf(e);
      const dx = er.left - lr.right;
      if (Math.abs(er.top - lr.top) > 8 || dx < -4 || dx > 120) continue;
      const hn = hnText(e);
      if (hn === null) busy = true;
      else if (HN_VALUE.test(hn) && (!best || dx < best.dx) && !isSearchBox(e)) best = { edit: e, hn, dx };
    }
  }
  return best ?? (busy ? undefined : null);
}

/** shownHn's answer for a patient screen whose HN is only drawn: ask the server which visit this PC has open. */
export const HN_DRAWN = "drawn";
/**
 * Patient areas that show no HN as text: the drawn patient frame (4.69.12.2), and the pharmacy dispensing screen, which
 * paints the patient in TDispScrollHost; HOSxP locks the visit for this PC when either opens (seen 2026-12-29).
 */
const DRAWN_FRAMES = new Set(["TPatientInformationType2Frame", "THOSxPDiepensingDispenseEntryFrame"]);

/** The visible patient area inside a window whose HN cannot be read as text, if any. */
const findDrawnFrame = (win: Hwnd) =>
  w.children(win).find((h) => DRAWN_FRAMES.has(w.className(h)) && w.isVisible(h) && findHnEdit(h) === null) ?? null;

/** Read the HN shown on a form (used for the saved form); null if none or unreadable. */
export function readHn(form: Hwnd): string | null {
  return findHnEdit(form)?.hn ?? null;
}

/** visitRange: the date filter of the visit list behind a diagnosis-entry save (see readVisitRange). */
/** hnDrawn: the form shows a patient, but its HN is a picture (hn is null then). */
export type ScreenInfo = { form: string; formHwnd: Hwnd; hn: string | null; hnDrawn: boolean; bounds: w.Rect; visitRange?: VisitRange };
export type VisitRange = { from: string; to: string };

export function describeScreen(saveButton: Hwnd): ScreenInfo | null {
  const form = ownerForm(saveButton);
  if (!form) return null;
  const cls = w.className(form);
  const visitRange = cls === DIAGNOSIS_ENTRY_FORM ? (readVisitRange() ?? undefined) : undefined;
  const hnDrawn = findDrawnFrame(form) !== null;
  return { form: cls, formHwnd: form, hn: hnDrawn ? null : readHn(form), hnDrawn, bounds: w.rectOf(w.rootOf(form)), ...(visitRange && { visitRange }) };
}

/**
 * งานเวชระเบียน codes in TPatientOPDVisitDiagnosisEntryForm, opened from TPatientOPDVisitListForm (an MDI child of
 * TMainForm). The dialog shows no VN or visit date, and a save without changes writes nothing, so the server cannot
 * find the visit by save time; the list's date filter (two TcxDateEdit, d/m/yyyy in Buddhist years, e.g.
 * "19/5/2567") plus the dialog's HN names it instead. Seen on HOSxP 4.69.4.28, 2026-11-24.
 */
const DIAGNOSIS_ENTRY_FORM = "TPatientOPDVisitDiagnosisEntryForm";
const VISIT_LIST_FORM = "TPatientOPDVisitListForm";

/** "19/5/2567" -> "2024-05-19"; null unless a real date in Buddhist years. */
export function parseThaiDate(text: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3]) - 543];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** The visit list's date filter (left edit = from, right = to); null when the list is not open or unreadable. */
export function readVisitRange(): VisitRange | null {
  for (const top of w.topWindows().filter(isHosxpWindow)) {
    const list = w.children(top).find((h) => w.className(h) === VISIT_LIST_FORM);
    if (!list) continue;
    const dates = w
      .children(list)
      .filter((h) => w.className(h) === "TcxDateEdit" && w.isVisible(h))
      .map((h) => ({ left: w.rectOf(h).left, iso: parseThaiDate(w.windowTextOrNull(h, 20) ?? "") }))
      .sort((a, b) => a.left - b.left);
    if (dates.length !== 2 || !dates[0].iso || !dates[1].iso) return null;
    const [from, to] = [dates[0].iso, dates[1].iso].sort();
    return { from, to };
  }
  return null;
}

/** HN currently shown on a HOSxP form; null if the form is gone or shows no HN. */
export function currentHn(form: Hwnd): string | null {
  return w.isAlive(form) && w.isVisible(form) ? readHn(form) : null;
}

let hnCache: { top: Hwnd; edit: Hwnd } | null = null;

/** Visible top-level HOSxP windows: the foreground one first, the rest in z-order (a dialog over the main form wins). */
function hosxpWindows(): Hwnd[] {
  const hosxp = w.topWindows().filter((h) => isHosxpWindow(h) && w.className(h) !== "TApplication"); // z-order, top first
  const fg = w.rootOf(w.foregroundWindow());
  return hosxp.sort((a, b) => Number(w.sameHwnd(b, fg)) - Number(w.sameHwnd(a, fg))); // stable: the rest keep z-order
}

const DRUG_LABEL = /^\s*ชื่อยา\s*\/\s*ค่าบริการ\s*$/;
/** Rescan for a drug box at most this often while the same window shows none (a scan reads every label's text). */
const DRUG_RESCAN_MS = 3000;
let drugCache: { top: Hwnd; edit: Hwnd | null; at: number } | null = null;

/**
 * The drug box of the order screen: the edit right below the label "ชื่อยา / ค่าบริการ" (same parent, its top
 * 0–40 px under the label's bottom, left edges within 20 px; the topmost such edit). null = none; undefined = busy.
 */
function findDrugEdit(win: Hwnd): Hwnd | null | undefined {
  const kids = w.children(win).filter((h) => w.isVisible(h));
  let busy = false;
  for (const lab of kids) {
    if (!w.className(lab).includes("Label")) continue;
    const t = w.windowTextOrNull(lab);
    if (t === null) busy = true;
    if (!t || !DRUG_LABEL.test(t)) continue;
    const parent = w.parentOf(lab);
    const lr = w.rectOf(lab);
    let best: { edit: Hwnd; top: number } | null = null;
    for (const e of kids) {
      if (!/Edit$/.test(w.className(e)) || !w.sameHwnd(w.parentOf(e), parent)) continue;
      const er = w.rectOf(e);
      const dy = er.top - lr.bottom;
      if (dy < 0 || dy > 40 || Math.abs(er.left - lr.left) > 20) continue;
      if (!best || er.top < best.top) best = { edit: e, top: er.top };
    }
    if (best) return best.edit;
  }
  return busy ? undefined : null;
}

/**
 * Text in HOSxP's drug box right now ("" = no box or empty), undefined = HOSxP busy. Polled once a second with the
 * HN: the box is cached per top window (one WM_GETTEXT per poll); with no box, the window is rescanned every few seconds.
 */
export function shownDrug(): string | undefined {
  const hosxp = hosxpWindows();
  const top = hosxp[0];
  const c = drugCache;
  if (c && w.sameHwnd(c.top, top)) {
    if (c.edit && w.isAlive(c.edit) && w.isVisible(c.edit)) return w.windowTextOrNull(c.edit, 200)?.trim() ?? undefined;
    if (!c.edit && Date.now() - c.at < DRUG_RESCAN_MS) return "";
  }
  drugCache = null;
  let busy = false;
  for (const win of hosxp) {
    const edit = findDrugEdit(win);
    if (edit) {
      drugCache = { top, edit, at: Date.now() };
      return w.windowTextOrNull(edit, 200)?.trim() ?? undefined;
    }
    if (edit === undefined) busy = true;
  }
  if (busy) return undefined;
  if (top) drugCache = { top, edit: null, at: Date.now() };
  return "";
}

/**
 * HN shown in HOSxP right now (for the top bar); null = none, undefined = HOSxP busy (keep the last one), HN_DRAWN =
 * a patient is open but the HN is a picture.
 * Windows are tried foreground first, then in z-order (a dialog over the main form wins).
 * Polled about once a second: the HN edit found is cached while the same window stays on top, so a poll is
 * usually one EnumWindows + one WM_GETTEXT; it re-scans the children only when the top window or the edit changes.
 */
export function shownHn(): string | null | undefined {
  const hosxp = hosxpWindows();
  const top = hosxp[0];
  if (top && findDrawnFrame(top)) return HN_DRAWN; // class names only: ~2 ms
  if (hnCache && w.sameHwnd(hnCache.top, top) && w.isAlive(hnCache.edit) && w.isVisible(hnCache.edit)) {
    const hn = hnText(hnCache.edit);
    if (hn === null) return undefined;
    if (HN_VALUE.test(hn)) return hn;
  }
  hnCache = null;
  let busy = false;
  for (const win of hosxp) {
    if (findDrawnFrame(win)) return HN_DRAWN;
    const found = findHnEdit(win);
    if (found) {
      hnCache = { top, edit: found.edit };
      return found.hn;
    }
    if (found === undefined) busy = true;
  }
  return busy ? undefined : null;
}

/**
 * True when a visible HOSxP runs elevated ("Run as administrator") but this agent does not: Windows then hides
 * HOSxP's clicks/keys from our low-level hooks, so saves are never seen (the HN can still be read).
 */
export function savesHidden(): boolean {
  if (w.isElevated()) return false;
  return w.topWindows().some((h) => isHosxpWindow(h) && w.isVisible(h) && w.isProcessElevated(w.processIdOf(h)) === true);
}
