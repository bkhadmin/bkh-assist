import type { AgentAuthenResponse, DrugLabItem, Opportunity, RduHit, RefillContactRequest, RefillContext, RefillList, RefillNotices, RefillRequest, RluItem } from "@bkh/shared";

/** A missing / should-have field of a save check. Never contains names/CID. */
export type AlertItem = { label: string; severity: "error" | "warning" };
/** Add-on service hint (patient qualifies for a billable service). Not missing data. */
/** price: baht from the HOSxP items set in admin; null/absent = no icode set */
export type AlertOpportunity = { code?: string; category: string; label: string; price?: number | null; detail?: Opportunity["detail"] };

/** Result of a HOSxP save check. Shown only on the top bar ("บันทึก" badge) and its large panel. */
export type AlertState =
  | { kind: "checking"; hn: string | null; module: string }
  | { kind: "ok"; hn: string | null; module: string; opportunities: AlertOpportunity[] }
  | { kind: "missing"; hn: string | null; module: string; items: AlertItem[]; opportunities: AlertOpportunity[] }
  | { kind: "ambiguous"; hn: string | null; module: string; count: number }
  | { kind: "error"; message: string };
/**
 * The latest save check, kept for the SAVED patient (HOSxP clears the screen after F9, so it outlives the HN on
 * screen): time of the save ("HH:mm") and that patient's name (null until fetched / unknown).
 */
export type SaveCheck = AlertState & { at: string; name: string | null };

/** Which panel of the lab window is open; "rlu" is a dropdown anchored under its top bar badge; "warn" is the warning popup. */
export type Panel = "save" | "rlu" | "rdu" | "opps" | "ppb" | "ofc" | "authen" | "settings" | "refill" | "refillNotice" | "refillList" | "drugLab" | "model3" | "warn";
/** A warning popup (any module). Lines starting with "•" are an item's headline, the others its muted detail. */
export type Warning = { title: string; hn: string | null; lines: string[] };
/** The settings panel ("ตั้งค่าจุดบริการ"): the modules an admin switched on, and the one this machine uses. */
export type ServicePoint =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; modules: { code: string; label: string; description: string | null }[]; selected: string[]; saving: boolean; saved: boolean };
/** What the top bar shows: the HN HOSxP displays right now (null = none), its RLU items and opportunities. Never names/CID. */
export type TopbarStatus = {
  hn: string | null;
  /** the open panel window (its button shows as pressed), null = closed */
  panel: Panel | null;
  /** a newer agent version has been downloaded and can be installed (null = up to date) */
  update: string | null;
  /** this machine has the pharmacy module: show the "Refill" and "นัด refill" buttons */
  refill: boolean;
  /** this machine has a module that must see refill notices: say so while they are not known */
  refillWatch: boolean;
  /** unfinished refill plans of the patient on screen; how much is shown depends on the level */
  notices: { state: "loading" } | { state: "error" } | ({ state: "ok" } & Omit<RefillNotices, "hn">);
  /** the pharmacy's due list: rows to act on; urgent = one is overdue or due today */
  refillList: { state: "loading" } | { state: "error" } | { state: "ok"; count: number; urgent: boolean };
  /** HOSxP runs as Administrator but this agent does not: its saves cannot be seen (red warning badge) */
  blind: boolean;
  /** latest save check (of the saved patient, who may have left the screen): red blinking badge when data is missing; null = none */
  save: SaveCheck | null;
  /** RLU (Rational Lab Use) items in admin order; the badge blinks red when any item warns */
  rlu: { state: "loading" } | { state: "error" } | { state: "ok"; items: RluItem[] };
  /** RDU (Rational Drug Use) rules the latest visit's saved drugs/diagnoses hit: the "RDU" badge */
  rdu: { state: "loading" } | { state: "error" } | { state: "ok"; hits: RduHit[] };
  /** drugs of the latest visit (or in HOSxP's drug box) whose labs must be checked, with their last results: the "ยา·แล็บ" badge */
  drugLab: { state: "loading" } | { state: "error" } | { state: "ok"; items: DrugLabItem[] };
  /** the patient's latest visit from /api/agent/authen: name, right (hipdata) and NHSO "ปิดสิทธิ" (close); null date = no visit */
  authen: { state: "loading" } | { state: "error" } | ({ state: "ok" } & Omit<AgentAuthenResponse, "hn">);
  /** opportunities (e.g. PP) the patient's latest visit matches: the "จัดเก็บ" badge */
  /** items: matched by the latest visit; all: every item switched on for this machine (the PPFS panel lists the rest dimmed) */
  opps: { state: "loading" } | { state: "error" } | { state: "ok"; items: AlertOpportunity[]; all?: AlertOpportunity[] };
};
/** Refill panel -> main: a server action; main adds the machine and the HN on screen. null = (re)load. */
type WithoutWho<T> = T extends unknown ? Omit<T, "machine" | "hn"> : never;
export type RefillCommand = WithoutWho<RefillRequest>;
export type RefillResult = { ok: true; context: RefillContext } | { ok: false; messages: string[] };
/** Due list panel -> main: record a call; main adds the machine. null = (re)load. */
export type RefillContactCommand = Omit<RefillContactRequest, "machine">;
export type RefillListResult = { ok: true; list: RefillList } | { ok: false; messages: string[] };
/** top bar renderer -> main */
export type TopbarCommand = { type: "collapse" } | { type: "expand" } | { type: "panel"; panel: Panel | null } | { type: "update" };
/** What the panel window shows. Sent main -> lab renderer. */
/** Settings panel: the server address in use and the result of the last change (tested before it is kept). */
export type ServerSetting = { url: string; state: "idle" | "testing" | "saved" | "error"; message?: string };
export type LabView = { hn: string | null; panel: Panel; save: SaveCheck | null; settings: ServicePoint; server?: ServerSetting; /** this agent's version, shown in the settings panel */ version?: string; rlu: TopbarStatus["rlu"]; rdu: TopbarStatus["rdu"]; /** the "warn" panel */ warning?: Warning; /** the "refillNotice" panel */ notices?: TopbarStatus["notices"]; opps: TopbarStatus["opps"]; /** the "drugLab" panel */ drugLab?: TopbarStatus["drugLab"]; authen: TopbarStatus["authen"]; /** demo screenshots only: this RLU item starts expanded */ demoExpand?: string };
