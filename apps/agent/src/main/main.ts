/**
 * bkh_assist agent — Electron main process (background app: top bar + a tray icon to quit).
 *
 *   HOSxP "บันทึก"/F9  ->  SaveWatcher  ->  Checker (polls server)  ->  top bar "บันทึก" badge (+ large panel)
 *
 * Flags:
 *   --demo --shot-dir=<dir>   save PNGs of the top bar and its panels with sample data (no HOSxP or server), then quit
 */
import { app, Menu, Tray } from "electron";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REFILL_MODULE, type RduHit, type RefillContext, type RefillDue, type RefillList, type RefillNotice, type RefillPlan } from "@bkh/shared";
import type { AlertState, LabView, Panel, RefillContactCommand, RefillListResult, SaveCheck, ServerSetting, ServicePoint, TopbarStatus, Warning } from "../shared/alert-state";
import { Checker, type CheckOutcome } from "./checker";
import { loadConfig, normalizeServerUrl, saveServerUrl, type AgentConfig } from "./config";
import { relaunchElevated } from "./elevate";
import { ModuleConfig, REFRESH_MS } from "./module-config";
import { HN_DRAWN, isHosxpWindow, savesHidden, shownDrug, shownHn } from "./hosxp";
import { watchLabTicks } from "./lab-tick";
import { fetchAuthen, fetchDrugLab, fetchOpenHn, fetchOpportunities, fetchRdu, fetchRefillNotices, fetchRlu, refill, refillList, servicePoint, testServer } from "./lab";
import { LabWindow } from "./lab-window";
import { LockedHn } from "./locked-hn";
import { TopbarWindow } from "./topbar-window";
import { trayIcon } from "./tray-icon";
import { installUpdate, startUpdater } from "./updater";
import { SaveWatcher, type SaveEvent } from "./watcher";
import * as w from "./win32";

const args = process.argv.slice(1);
const HN_POLL_MS = 1000;
const REFILL_LIST_MS = 10 * 60 * 1000;
/** Modules whose staff must see refill notices (the server decides how much each one sees). */
const REFILL_WATCH = [REFILL_MODULE, "Doctorcheck", "OPDVisitcheck"];
const DEMO = args.includes("--demo");
const SHOT_DIR = args.find((a) => a.startsWith("--shot-dir="))?.slice("--shot-dir=".length);

// the demo may run next to the real agent; only the real agent is single-instance
if (!DEMO && !app.requestSingleInstanceLock()) app.quit();
// not elevated (Start menu, restart after an update): let the installer's logon task start us elevated
let elevateFailed = false;
if (!DEMO && app.isPackaged && !w.isElevated() && app.hasSingleInstanceLock()) {
  app.releaseSingleInstanceLock(); // the elevated copy must get the lock
  if (relaunchElevated(join(app.getPath("userData"), "elevate-try"))) app.exit(0);
  else {
    elevateFailed = true;
    app.requestSingleInstanceLock();
  }
}
app.setAppUserModelId("bkh_assist.agent");

let tray: Tray | null = null; // module-level: a Tray that gets garbage-collected disappears

// A packaged GUI app has no console, so log lines also go to %APPDATA%\bkh_assist agent\logs\agent.log
// One rotation at 1 MB keeps it small. Never log names/CID; HN only as yes/no.
const LOG_MAX_BYTES = 1024 * 1024;
let logFile: string | null = null;
function log(...parts: unknown[]) {
  const line = [new Date().toISOString(), ...parts.map((p) => (p instanceof Error ? (p.stack ?? p.message) : String(p)))].join(" ");
  console.log(line);
  try {
    logFile ??= (mkdirSync(app.getPath("logs"), { recursive: true }), join(app.getPath("logs"), "agent.log"));
    if (existsSync(logFile) && statSync(logFile).size > LOG_MAX_BYTES) renameSync(logFile, `${logFile}.1`);
    appendFileSync(logFile, line + "\n");
  } catch {
    // logging must never break the agent
  }
}
console.error = (...parts: unknown[]) => log("ERROR", ...parts); // watcher/checker report through console.error
process.on("uncaughtException", (err) => log("uncaughtException", err));
process.on("unhandledRejection", (err) => log("unhandledRejection", err));

function toAlert(moduleLabel: string, ev: SaveEvent, outcome: CheckOutcome): AlertState | null {
  const base = { hn: ev.hn, module: moduleLabel };
  if (outcome.kind === "error") return { kind: "error", message: outcome.message };
  if (outcome.kind !== "result") return null; // cancelled / superseded / denied by admin settings: stay quiet
  const r = outcome.response;
  const opportunities = r.opportunities.map(({ category, label }) => ({ category, label }));
  if (r.status === "ok") return { kind: "ok", ...base, opportunities };
  if (r.status === "ambiguous") return { kind: "ambiguous", ...base, count: r.candidates?.length ?? 2 };
  if (r.status === "missing")
    return {
      kind: "missing",
      ...base,
      items: r.results.filter((x) => !x.passed).map((x) => ({ label: x.label, severity: x.severity })),
      opportunities,
    };
  return null;
}

let warnWin: LabWindow | null = null;
/**
 * Warning popup for any module (RDU before a drug is saved, lab-tick, …): centred, always on top and shown without
 * taking focus from HOSxP (the user is typing there). A newer warning replaces the open one; "รับทราบ", ✕ or Esc closes it.
 * Call after the app is ready.
 */
export function showWarning(warning: Warning, opts: { offscreen?: boolean } = {}) {
  warnWin ??= new LabWindow(() => {}, undefined, () => warnWin?.close());
  const none = { state: "loading" } as const;
  const view: LabView = { hn: warning.hn, panel: "warn", warning, save: null, settings: none, rlu: none, rdu: none, opps: none, authen: none };
  if (warnWin.isOpen()) warnWin.update(view);
  else warnWin.open(view, { inactive: true, ...opts });
}

/** Warning lines for RDU hits of a drug not saved yet: "• <rule>: <drug strength>", then the rule's criteria. */
const drugLabel = (d: RduHit["drugs"][number]) => [d.name, d.strength].filter(Boolean).join(" ");
const rduLines =(hits: RduHit[]) => hits.flatMap((h) => [`• ${h.label}: ${h.drugs.filter((d) => d.pending).map(drugLabel).join(", ")}`, h.criteria]);

/** Made-up HN for the demo; never put a real patient number in source. */
const DEMO_HN = "0001234";

async function runDemo(cfg: AgentConfig) {
  const save: SaveCheck = {
    kind: "missing",
    hn: DEMO_HN,
    module: cfg.moduleLabel,
    at: "09:41",
    name: "นายทดสอบ ระบบเตือนสติ",
    items: [
      { label: "ความดันโลหิต (BP)", severity: "error" },
      { label: "อาการสำคัญ (CC)", severity: "error" },
      { label: "ประวัติแพ้ยา", severity: "warning" },
    ],
    opportunities: [],
  };
  if (!SHOT_DIR) return app.quit();
  {
    mkdirSync(SHOT_DIR, { recursive: true });
    const bar = new TopbarWindow({ dock: false, offscreen: true });
    const rlu = {
      state: "ok" as const,
      items: [
        { code: "HBA1C", label: "HbA1c", warn: true, message: "ตรวจ HbA1c แล้วภายใน 90 วัน · แนวทาง RLU: ห่างกันอย่างน้อย 3 เดือน", results: [{ date: "2026-04-16", value: "8.4", name: "HbA1c" }, { date: "2025-11-12", value: "10.1", name: "HbA1c" }, { date: "2025-05-20", value: "6.4", name: "HbA1c" }] },
        { code: "LDL", label: "LDL", warn: false, message: null, results: [{ date: "2026-09-02", value: "96", name: "LDL-C (direct)" }] },
        { code: "CREATININE", label: "Creatinine", warn: false, message: null, results: [{ date: "2026-10-01", value: "1.02", name: "Creatinine" }, { date: "2026-03-11", value: "0.98", name: "Creatinine" }, { date: "2025-09-30", value: "1.10", name: "Creatinine (enzymatic)" }] },
        { code: "UACR", label: "Urine albumin/creatinine", warn: false, message: null, results: [] },
      ],
    };
    const demoSettings = {
      state: "ok" as const,
      saving: false,
      saved: false,
      selected: ["OPDVisitcheck"],
      modules: [
        { code: "OPDVisitcheck", label: "ซักประวัติ OPD", description: "ตรวจการบันทึกหน้าซักประวัติ OPD: สัญญาณชีพ น้ำหนัก ส่วนสูง และอาการสำคัญ" },
        { code: "Doctorcheck", label: "ห้องตรวจแพทย์", description: "ตรวจการบันทึกของแพทย์: แพทย์ผู้ตรวจ การวินิจฉัยหลัก และการตรวจร่างกาย" },
      ],
    };
    const noAuthen = { state: "ok" as const, name: "นายทดสอบ ระบบเตือนสติ", visitDate: "2026-11-06", visitAt: "2026-11-06 08:15", authCode: null, hipdata: "UCS", close: null, model3: { date: "2026-11-06", latest: true, drugs: ["AMLODIPINE 5 mg.", "LOSARTAN TAB 50 mg."], items: [{ id: "demo-1", icode: "0000001", name: "AMLODIPINE 5 mg.", units: "เม็ด", howto: "รับประทานครั้งละ 1 เม็ด วันละ 1 ครั้ง หลังอาหารเช้า" }, { id: "demo-2", icode: "0000002", name: "LOSARTAN TAB 50 mg.", units: "เม็ด", howto: null }] } };
    const opps = { state: "ok" as const, items: [{ code: "PP.COLORECTAL", category: "PP", label: "คัดกรองมะเร็งลำไส้ใหญ่ (FIT)", price: 60, detail: { basis: "อายุ 62 ปี", lastDone: "2024-03-12", due: "ก่อนอายุครบ 71 ปี" } }, { code: "PP.ELDER_FLU", category: "PP", label: "วัคซีนไข้หวัดใหญ่ประจำปี", detail: { basis: "อายุ 62 ปี", lastDone: null, due: "2027-09-30" } }, { code: "PPB.FLUORIDE", category: "PPB", label: "เคลือบฟลูออไรด์ ยังไม่บันทึกปีงบนี้", detail: { basis: "อายุ 8 ปี", lastDone: null, due: "2027-09-30" } }, { code: "OFC.TTM", category: "OFC", label: "แพทย์แผนไทย (นวด ประคบ ยาสมุนไพร)", price: 250 }, { code: "OFC.DENTAL", category: "OFC", label: "ทันตกรรม (ตรวจฟัน ขูดหินปูน อุดฟัน)", price: 1200 }], all: [{ code: "PP.COLORECTAL", category: "PP", label: "คัดกรองมะเร็งลำไส้ใหญ่ (FIT)", price: 60 }, { code: "PP.ELDER_FLU", category: "PP", label: "วัคซีนไข้หวัดใหญ่ประจำปี" }, { code: "PP.UPT", category: "PP", label: "ค่าบริการทดสอบการตั้งครรภ์ (4-ANC-PRT) ยังไม่ได้คิด", price: 75 }, { code: "PP.LIPID_SCREEN", category: "PP", label: "คัดกรองไขมันในเลือด (Total cholesterol + HDL)", price: 160 }] };
    const rdu = {
      state: "ok" as const,
      hits: [
        { code: "RDU.URI_ABX", label: "URI/หลอดลมอักเสบเฉียบพลัน ได้ยาปฏิชีวนะ", criteria: "ICD-10 J00–J06, J20–J21 ไม่ควรได้ยาปฏิชีวนะ (เป้าหมาย ≤ 20%)", drugs: [{ name: "Amoxicillin", strength: "500 mg", qty: 20, units: "แคปซูล", howto: "รับประทานครั้งละ 1 แคปซูล วันละ 3 ครั้ง หลังอาหาร", pending: false }], dx: [] },
        { code: "RDU.ASTHMA_ICS", label: "โรคหืด ไม่ได้ยาสูดสเตียรอยด์", criteria: "ICD-10 J45–J46 ควรได้ยาสูดสเตียรอยด์ (เป้าหมาย ≥ 80%)", drugs: [], dx: ["J45.9"] },
      ],
    };
    // made-up drug-lab items: a saved drug with two labs (a ">90" bound, one never tested), one only typed in the drug box
    const drugLab = {
      state: "ok" as const,
      items: [
        { id: 1, drug: "metformin", matched: [{ name: "METFORMIN TAB 500 mg.", pending: false }], labs: [
          { code: "EGFR", name: "eGFR", unit: "mL/min/1.73m2", results: [{ date: "2026-10-01", value: "52.4" }, { date: "2026-06-15", value: "58.2" }, { date: "2026-02-20", value: "66.0" }, { date: "2025-10-08", value: "74.5" }, { date: "2025-05-12", value: ">90" }] },
          { code: "UACR", name: "Urine albumin/creatinine", unit: "mg/g", results: [] },
        ] },
        { id: 2, drug: "spironolactone", matched: [{ name: "SPIRONOLACTONE TAB 25 mg.", pending: true }], labs: [
          { code: "K", name: "Potassium", unit: "mmol/L", results: [{ date: "2026-10-01", value: "hemolyzed" }, { date: "2026-06-15", value: "4.8" }] },
        ] },
        { id: 3, drug: "allopurinol", matched: [{ name: "ALLOPURINOL TAB 100 mg.", pending: false, lastDate: "2026-08-20" }], labs: [
          { code: "CR", name: "Creatinine", unit: "mg/dl", results: [{ date: "2026-08-20", value: "1.32" }, { date: "2026-02-11", value: "1.18" }] },
        ] },
      ],
    };
    const pendingHit = { code: "RDU.NSAID_DUP", label: "ใช้ยา NSAIDs ซ้ำซ้อน", criteria: "ไม่ควรได้ยา NSAIDs ตั้งแต่ 2 ชนิดพร้อมกัน (เป้าหมาย ≤ 5%)", drugs: [{ name: "Ibuprofen", strength: "400 mg", qty: 20, units: "เม็ด", howto: null, pending: false }, { name: "Diclofenac", strength: "25 mg", qty: null, units: null, howto: null, pending: true }], dx: [] };
    const notices: RefillNotice[] = [
      { planId: 1, status: "booked", round: 2, rounds: 3, due: "2026-12-22", owed: false, start: "2026-11-27", end: "2027-01-26", items: [{ name: "METFORMIN TAB 500 mg.", units: "เม็ด", left: 70 }, { name: "SIMVASTATIN TAB 20 mg.", units: "เม็ด", left: 35 }] },
      { planId: 2, status: "verified", round: 2, rounds: 2, due: "2026-12-29", owed: false, start: "2026-11-30", end: "2027-01-28", items: [{ name: "AMLODIPINE TAB 5 mg.", units: "เม็ด", left: 30 }] },
    ];
    const barDemo: TopbarStatus = { hn: DEMO_HN, panel: null, update: "0.2.0", refill: true, refillWatch: true, notices: { state: "ok", level: "pharmacy", notices: [] }, refillList: { state: "ok", count: 0, urgent: false }, blind: false, save, authen: noAuthen, rlu, rdu, drugLab, opps };
    const bars: Record<string, Partial<TopbarStatus>> = {
      "0-topbar": {},
      "0-topbar-pharmacy": { notices: { state: "ok", level: "pharmacy", notices }, refillList: { state: "ok", count: 6, urgent: true } },
      "0-topbar-doctor": { refill: false, notices: { state: "ok", level: "doctor", notices } },
      "0-topbar-basic": { refill: false, notices: { state: "ok", level: "basic", notices: notices.slice(0, 1) } },
      "0-topbar-unknown": { notices: { state: "error" }, refillList: { state: "error" } },
      "0-topbar-no-patient": { hn: null, save: null, authen: { state: "loading" }, notices: { state: "loading" }, refillList: { state: "ok", count: 6, urgent: true } },
    };
    for (const [name, patch] of Object.entries(bars)) {
      bar.update({ ...barDemo, ...patch });
      await new Promise((r) => setTimeout(r, 1200)); // two whole blinks: the lights are on
      writeFileSync(join(SHOT_DIR, `${name}.png`), (await bar.capture()).toPNG());
    }
    const refillDemo: RefillContext = {
      hn: DEMO_HN, vn: "691127000000", staff: "demo", start: "2026-11-27", time: "09:30", otherVisits: [], holidays: ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-12", "2026-12-13", "2026-12-19", "2026-12-20", "2026-12-26", "2026-12-27", "2026-12-31", "2027-01-01"], holidaysUntil: "2027-12-31",
      appointments: [{ id: 1, date: "2027-01-26", time: "08:00", clinic: "โรคเบาหวาน", clinicDays: [2] }],
      items: [
        { id: "a", name: "METFORMIN TAB 500 mg.", units: "เม็ด", usage: "รับประทาน ครั้งละ 1 เม็ด วันละ 2 ครั้ง หลังอาหาร เช้า-เย็น", qty: 120, perDay: 2, inPlan: false },
        { id: "b", name: "SIMVASTATIN TAB 20 mg.", units: "เม็ด", usage: "รับประทาน ครั้งละ 1 เม็ด ก่อนนอน", qty: 60, perDay: 1, inPlan: false },
        { id: "c", name: "PARACETAMOL TAB 500 mg.", units: "เม็ด", usage: "รับประทาน ครั้งละ 1 เม็ด ทุก 4-6 ชั่วโมง เวลาปวด", qty: 20, perDay: null, inPlan: false },
      ],
      canSave: false,
      bookingDb: null,
      plan: null,
      changed: [],
      due: [],
      closed: [],
    };
    const listDemo: RefillList = {
      today: "2026-12-22",
      notifyDays: 7,
      rows: [
        { ...notices[0], planId: 11, hn: "0001235", due: "2026-12-18", owed: true, items: notices[0].items.slice(1), lastContact: { at: "2026-12-21 10:20", result: "no_answer", note: "", by: "demo" } },
        { ...notices[0], planId: 12, hn: DEMO_HN, lastContact: null },
        { ...notices[0], planId: 13, hn: "0001236", due: "2026-12-29", round: 3, lastContact: { at: "2026-12-22 09:05", result: "other", note: "ญาติรับสาย จะแจ้งคนไข้ให้มารับยาตามนัด", by: "demo" } },
        { ...notices[1], planId: 14, hn: "0001237", lastContact: null },
      ],
    };
    let refillAnswer = refillDemo;
    const lab = new LabWindow(() => {}, undefined, undefined, undefined, async () => ({ ok: true, context: refillAnswer }), async () => ({ ok: true, list: listDemo }));
    lab.open({ hn: DEMO_HN, panel: "rlu", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen, demoExpand: "CREATININE" }, { offscreen: true });
    await new Promise((r) => setTimeout(r, 700));
    writeFileSync(join(SHOT_DIR, "0-rlu.png"), (await lab.capture()).toPNG());
    lab.open({ hn: DEMO_HN, panel: "opps", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen }, { offscreen: true });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-opps.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "authen", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-authen.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "settings", save, settings: demoSettings, server: { url: "http://10.10.10.159:85", state: "saved" }, version: app.getVersion(), rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-settings.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "ofc", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-ofc.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "save", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-save.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "ppb", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-ppb.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "rdu", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-rdu.png"), (await lab.capture()).toPNG());
    lab.update({ hn: DEMO_HN, panel: "drugLab", save, settings: demoSettings, rlu, rdu, drugLab, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-druglab.png"), (await lab.capture()).toPNG());
    writeFileSync(join(SHOT_DIR, "0-druglab-bottom.png"), (await lab.capture("document.querySelector('.body').scrollTo(0, 9999)")).toPNG());
    lab.update({ hn: DEMO_HN, panel: "model3", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen });
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(SHOT_DIR, "0-model3.png"), (await lab.capture()).toPNG());
    lab.close();
    await new Promise((r) => setTimeout(r, 300));
    const refillView: LabView = { hn: DEMO_HN, panel: "refill", save, settings: demoSettings, rlu, rdu, opps, authen: noAuthen };
    const panelShot = async (name: string, view: LabView, before?: string) => {
      lab.open(view, { offscreen: true });
      await new Promise((r) => setTimeout(r, 900));
      writeFileSync(join(SHOT_DIR, `${name}.png`), (await lab.capture(before)).toPNG());
      lab.close();
      await new Promise((r) => setTimeout(r, 300));
    };
    await panelShot("0-refill", refillView, "document.querySelectorAll('.refill-pick input').forEach((x, i) => i < 2 && x.click())");
    const plan: RefillPlan = { id: 1, status: "verified", bookedDb: null, start: "2026-11-27", end: "2027-01-26", dates: ["2026-11-27", "2026-12-22"], createdBy: "demo", items: refillDemo.items.slice(0, 2).map((i, k) => ({ id: i.id, name: i.name, units: i.units, usage: i.usage, total: i.qty, perDay: i.perDay!, qty: [[50, 70], [25, 35]][k] })) };
    refillAnswer = { ...refillDemo, bookingDb: "hosxp_train", plan };
    await panelShot("0-refill-plan", refillView, "[...document.querySelectorAll('.refill .actions .primary')].at(-1).click()");

    // 5 rounds, long names, one drug already in another plan and one ordered twice
    const longName = "SACUBITRIL + VALSARTAN FILM-COATED TABLET 97 mg. + 103 mg. (ยาบัญชี จ(2) ต้องขออนุมัติก่อนใช้)";
    const longItem = { ...refillDemo.items[0], id: "d", name: longName, usage: "รับประทาน ครั้งละ 1 เม็ด วันละ 2 ครั้ง หลังอาหาร เช้า-เย็น รับประทานติดต่อกันทุกวันจนยาหมด ห้ามหยุดยาเอง" };
    refillAnswer = { ...refillDemo, items: [{ ...refillDemo.items[0], inPlan: true }, longItem, { ...longItem, id: "e" }] };
    await panelShot("0-refill-5", refillView, "document.querySelectorAll('.refill-rounds input')[3].click(); document.querySelectorAll('.refill-pick input')[1].click()");
    await panelShot("0-refill-5-bottom", refillView, "document.querySelectorAll('.refill-rounds input')[3].click(); document.querySelectorAll('.refill-pick input')[1].click(); setTimeout(() => document.querySelector('.body').scrollTo(0, 9999), 50)");

    // a refill day: not recorded yet (one label text changed), recorded with drugs owed, HOSxP changed after that
    const otherUsage = "รับประทาน ครั้งละ 1 เม็ด หลังอาหารเย็น";
    const due: RefillDue = {
      plan: { ...plan, status: "booked", bookedDb: "hosxp_train", dates: ["2026-11-27", "2026-12-15", "2027-01-05"], items: plan.items.map((i, k) => ({ ...i, qty: [[36, 42, 42], [18, 21, 21]][k] })) },
      round: 2, due: "2026-12-15", owed: false, saved: null, past: [],
      items: plan.items.map(({ id, name, units, usage, total }, k) => ({ id, name, units, usage, total, given: [36, 18][k], suggested: [42, 21][k], ordered: [42, 21][k], recorded: null, usageNow: [null, otherUsage][k], problem: null, otherDoctor: false })),
    };
    const owedItems = due.items.map((i, k) => ({ ...i, ordered: [42, 10][k], recorded: [42, 10][k] }));
    const dueDay: RefillContext = { ...refillDemo, start: "2026-12-15", appointments: [], bookingDb: "hosxp_train", items: refillDemo.items.map((i, k) => ({ ...i, inPlan: k < 2 })), due: [due] };
    refillAnswer = dueDay;
    await panelShot("0-refill-due", refillView);
    refillAnswer = { ...dueDay, due: [{ ...due, saved: { nextDue: "2026-12-18" }, items: owedItems.map((i) => ({ ...i, usageNow: null })) }] };
    await panelShot("0-refill-due-saved", refillView);
    refillAnswer = { ...dueDay, due: [{ ...due, saved: { nextDue: "2026-12-18" }, items: owedItems }] };
    await panelShot("0-refill-due-usage", refillView, "document.querySelector('.refill-due .primary').click()");
    refillAnswer = { ...dueDay, due: [{ ...due, saved: { nextDue: "2026-12-18" }, items: owedItems.map((i, k) => ({ ...i, ordered: [30, 10][k], usageNow: null })) }] };
    await panelShot("0-refill-due-changed", refillView);
    // an early visit for owed drugs: 5 rounds, long names, every warning, and the step that names the drugs
    const dueLong: RefillDue = {
      ...due, round: 4, owed: true, due: "2026-12-18",
      plan: { ...due.plan, dates: ["2026-11-27", "2026-12-04", "2026-12-08", "2026-12-15", "2027-01-05"] },
      items: [{ ...due.items[0], name: longName, usage: longItem.usage, ordered: 30, usageNow: refillDemo.items[0].usage, otherDoctor: true }, { ...due.items[1], ordered: 0, usageNow: null, problem: "วิธีใช้ไม่ตรงกับแผน ให้ส่งกลับแพทย์" }],
    };
    refillAnswer = { ...dueDay, due: [dueLong], plan: { ...plan, id: 2, status: "completed", bookedDb: "hosxp_train" } };
    await panelShot("0-refill-due-confirm", refillView, "document.querySelector('.refill-result input').click(); setTimeout(() => document.querySelector('.refill-due .primary').click(), 50)");

    await panelShot("0-refill-doctor", { ...refillView, panel: "refillNotice", notices: { state: "ok", level: "doctor", notices } });
    await panelShot("0-refill-basic", { ...refillView, panel: "refillNotice", notices: { state: "ok", level: "basic", notices: [{ ...notices[0], items: [] }] } });
    await panelShot("0-refill-list", { ...refillView, panel: "refillList" }, "document.querySelectorAll('.due-main .plain')[1].click(); setTimeout(() => document.querySelectorAll('.due-results input')[2].click(), 50)");
    showWarning({ title: "แจ้งเตือน", hn: DEMO_HN, lines: rduLines([pendingHit]) }, { offscreen: true });
    await new Promise((r) => setTimeout(r, 700));
    writeFileSync(join(SHOT_DIR, "0-warn.png"), (await warnWin!.capture()).toPNG());
    warnWin!.close();
    bar.destroy();
  }
  app.quit();
}

app.whenReady().then(async () => {
  const { config: cfg, source } = loadConfig(app.getAppPath());
  log(`config from ${source}; server=${cfg.serverUrl} module=${cfg.module} machine=${cfg.machine}`);
  if (DEMO) return runDemo(cfg);

  const checker = new Checker(cfg);
  const modules = new ModuleConfig(cfg);
  if (!cfg.agentKey) log("WARNING: agentKey is empty; the server will reject checks");

  // Sticky top bar (replaces the tray icon): shows the HN HOSxP displays right now.
  // On a new HN it also fetches that patient's RLU items and "จัดเก็บ" opportunities (once per HN, again after a save of that patient).
  // Their buttons open a separate window: centred, or for RLU a dropdown under its badge.
  let bar: TopbarStatus = { hn: null, panel: null, update: null, refill: false, refillWatch: false, notices: { state: "loading" }, refillList: { state: "loading" }, blind: false, save: null, authen: { state: "loading" }, rlu: { state: "loading" }, rdu: { state: "loading" }, drugLab: { state: "loading" }, opps: { state: "loading" } };
  let settings: ServicePoint = { state: "loading" };
  let server: ServerSetting = { url: cfg.serverUrl, state: "idle" };
  const view = () => ({ hn: bar.hn, panel: bar.panel!, save: bar.save, settings, server, version: app.getVersion(), rlu: bar.rlu, rdu: bar.rdu, drugLab: bar.drugLab, opps: bar.opps, authen: bar.authen, notices: bar.notices });
  const showSettings = (next: ServicePoint) => {
    settings = next;
    if (lab.isOpen() && bar.panel === "settings") lab.update(view());
  };
  // Refetched on HN change and whenever จัดเก็บ/OFC opens: admin edits or a service-point change apply to the open patient.
  const refreshOpps = async () => {
    const hn = bar.hn;
    if (!hn) return;
    const r = await fetchOpportunities(cfg, hn);
    if (bar.hn === hn) setBar({ opps: r ? { state: "ok", ...r } : { state: "error" } });
  };
  // Also fetched again after every refill action: only the newest answer counts.
  let noticesAsked = 0;
  const loadNotices = async (hn: string) => {
    if (bar.hn !== hn) return;
    const asked = ++noticesAsked;
    const r = await fetchRefillNotices(cfg, hn);
    if (bar.hn === hn && asked === noticesAsked) setBar({ notices: r ? { state: "ok", ...r } : { state: "error" } });
  };
  // Drug-lab badge: asked again whenever the drug box changes (its drug may match too); only the newest answer counts.
  let drugText = ""; // HOSxP's drug box as last read (see checkDrug)
  let drugLabAsked = 0;
  const loadDrugLab = async (hn: string) => {
    const asked = ++drugLabAsked;
    const items = await fetchDrugLab(cfg, hn, drugText || undefined);
    if (bar.hn === hn && asked === drugLabAsked) setBar({ drugLab: items ? { state: "ok", items } : { state: "error" } });
  };
  // The pharmacy's due list, for its panel and for the count on the bar. One request at a time, in order: an older
  // answer never replaces a newer one. A refused call says nothing about the list, so the count stays.
  let listQueue: Promise<unknown> = Promise.resolve();
  const askRefillList = (cmd: RefillContactCommand | null): Promise<RefillListResult> => {
    const answer = listQueue.then(async () => {
      const r = await refillList(cfg, cmd);
      if (r.ok) setBar({ refillList: { state: "ok", count: r.list.rows.length, urgent: r.list.rows.some((x) => x.due <= r.list.today) } });
      else if (!cmd) setBar({ refillList: { state: "error" } });
      if (cmd) log(`refill call ${r.ok ? "saved" : "refused"}`);
      return r;
    });
    listQueue = answer.catch(() => {}); // an unexpected error must not stop the requests after it
    return answer;
  };
  // The on-screen patient's badges (Authen/close, RLU, RDU, opportunities, refill); one fetch at a time per HN.
  const loading = new Set<string>();
  const loadPatient = (hn: string) => {
    if (loading.has(hn)) return;
    loading.add(hn);
    void Promise.all([
      fetchAuthen(cfg, hn).then((a) => bar.hn === hn && setBar({ authen: a ? { state: "ok", ...a } : { state: "error" } })),
      fetchRlu(cfg, hn).then((items) => bar.hn === hn && setBar({ rlu: items ? { state: "ok", items } : { state: "error" } })),
      fetchRdu(cfg, hn).then((hits) => bar.hn === hn && setBar({ rdu: hits ? { state: "ok", hits } : { state: "error" } })),
      loadDrugLab(hn),
      refreshOpps(),
      loadNotices(hn),
    ]).finally(() => loading.delete(hn));
  };
  const loadSettings = async (module?: string) => {
    const r = await servicePoint(cfg, module);
    if (!r) return showSettings({ state: "error", message: "เชื่อมต่อ server ไม่ได้" });
    if (!r.active) return showSettings({ state: "error", message: "admin ปิดการใช้งานเครื่องนี้" });
    showSettings({ state: "ok", modules: r.modules, selected: r.selected, saving: false, saved: Boolean(module) });
    if (module) {
      log(`service point set to ${module}`);
      await modules.refresh(); // the next save is checked with the new module right away
      void refreshOpps();
      if (bar.hn) void loadNotices(bar.hn); // another module may see more or less of them
    }
  };
  const showServer = (next: ServerSetting) => {
    server = next;
    if (lab.isOpen() && bar.panel === "settings") lab.update(view());
  };
  // Settings panel: a new server address is tested first, then kept in agent.json and used at once (no restart).
  const changeServer = async (input: string) => {
    const url = normalizeServerUrl(input);
    if (!url) return showServer({ url: cfg.serverUrl, state: "error", message: "ที่อยู่ไม่ถูกต้อง ตัวอย่าง http://10.10.10.159:85" });
    if (url === cfg.serverUrl) return showServer({ url, state: "idle" });
    showServer({ url: cfg.serverUrl, state: "testing" });
    const problem = await testServer(cfg, url);
    if (problem) return showServer({ url: cfg.serverUrl, state: "error", message: problem });
    try {
      saveServerUrl(source, url);
    } catch (err) {
      log(`saving server url failed: ${(err as NodeJS.ErrnoException).code ?? err}`);
      return showServer({ url: cfg.serverUrl, state: "error", message: "บันทึกไม่ได้: ต้องเปิดเตือนสติด้วยสิทธิ์ Admin" });
    }
    log(`server changed to ${url}`);
    cfg.serverUrl = url; // cfg is shared by the checker, module config and every fetch
    showServer({ url, state: "saved" });
    await modules.refresh();
    void loadSettings();
    if (bar.hn) loadPatient(bar.hn);
    if (bar.refill) void askRefillList(null);
  };
  const ownPanel = (p: Panel) => p === "settings" || p === "save" || p === "refillList";
  const setBar = (patch: Partial<TopbarStatus>) => {
    bar = { ...bar, ...patch };
    topbar.update(bar);
    if (lab.isOpen() && bar.panel && (bar.hn || ownPanel(bar.panel))) lab.update(view());
  };
  const lab = new LabWindow(
    () => setBar({ panel: null }),
    (code) => {
      if (settings.state === "ok") showSettings({ ...settings, saving: true, saved: false });
      void loadSettings(code);
    },
    () => {
      setBar({ save: null }); // "รับทราบ"
      lab.close();
    },
    (url) => void changeServer(url),
    async (cmd) => {
      // the HN on screen now, not one the panel kept; the server also checks the visit open on this PC
      const { hn } = bar;
      if (!hn) return { ok: false, messages: ["ไม่มีคนไข้แสดงอยู่ใน HOSxP"] };
      const r = await refill(cfg, hn, cmd);
      if (cmd) log(`refill ${cmd.action} ${r.ok ? "ok" : "refused"}`);
      if (r.ok) void loadNotices(hn); // a reload too: it may follow an action whose result was not known
      if (r.ok && cmd) void askRefillList(null);
      return r;
    },
    askRefillList,
  );
  const topbar = new TopbarWindow({
    onPanel: (panel) => {
      if (panel === "settings") {
        settings = { state: "loading" };
        server = { url: cfg.serverUrl, state: "idle" };
        void loadSettings();
      }
      if (panel === "opps" || panel === "ppb" || panel === "ofc") void refreshOpps();
      if (panel && (bar.hn || ownPanel(panel))) {
        setBar({ panel });
        lab.open(view());
      } else lab.close();
    },
    onUpdate: () => {
      log(`installing update ${bar.update}`);
      installUpdate();
    },
  });
  startUpdater(log, (version) => {
    log(`update ${version} downloaded`);
    setBar({ update: version });
  });
  app.on("will-quit", () => topbar.destroy()); // give the reserved screen strip back to Windows

  // Tray icon: only a way to quit (right click). Everything else lives in the top bar.
  tray = new Tray(trayIcon());
  tray.setToolTip("เตือนสติ (bkh_assist)");
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "ปิดเตือนสติ (bkh_assist)", click: () => app.quit() }]));
  // RDU before saving: the text in HOSxP's "ชื่อยา / ค่าบริการ" box is checked against the visit's rules. A rule warns
  // once per patient until the box is emptied (cleared and re-entered = warn again, as in TopStickly); rules the saved
  // drugs already hit are on the RDU badge, not a pre-save warning.
  const warned = new Set<string>();
  const checkDrug = async () => {
    let t: string | undefined;
    try {
      t = shownDrug();
    } catch (err) {
      return log("drug box read failed", err);
    }
    // undefined: HOSxP busy. While the badge's hits are loading we cannot tell saved-only rules apart: retry next tick
    if (t === undefined || t === drugText || (t && bar.rdu.state === "loading")) return;
    drugText = t;
    const hn = bar.hn;
    if (hn) void loadDrugLab(hn); // emptied too: a drug only typed there no longer matches
    if (!t) return warned.clear();
    if (!hn) return;
    const hits = await fetchRdu(cfg, hn, t);
    if (!hits || bar.hn !== hn || drugText !== t) return; // the server failed, or the user moved on while we asked
    const saved = new Set(bar.rdu.state === "ok" ? bar.rdu.hits.map((h) => h.code) : []);
    const fresh = hits.filter((h) => h.drugs.some((d) => d.pending) && !saved.has(h.code) && !warned.has(h.code));
    if (!fresh.length) return;
    fresh.forEach((h) => warned.add(h.code));
    log(`rdu pre-save warning rules=${fresh.map((h) => h.code).join(",")}`);
    showWarning({ title: "แจ้งเตือน", hn, lines: rduLines(fresh) });
  };
  const lockedHn = new LockedHn(() => fetchOpenHn(cfg));
  setInterval(() => {
    let hn: string | null | undefined;
    try {
      hn = shownHn();
      if (hn === HN_DRAWN) hn = lockedHn.current();
      else if (hn !== undefined) lockedHn.reset();
    } catch (err) {
      log("topbar HN read failed", err);
      hn = undefined;
    }
    if (hn !== undefined && hn !== bar.hn) {
      // undefined: HOSxP busy, keep the last HN
      if (!bar.panel || !ownPanel(bar.panel)) lab.close(); // the open results belonged to the previous patient
      setBar({ hn, notices: { state: "loading" }, authen: { state: "loading" }, rlu: { state: "loading" }, rdu: { state: "loading" }, drugLab: { state: "loading" }, opps: { state: "loading" } });
      loading.clear(); // a fetch started before the user left and came back may have dropped some results: fetch again
      drugText = ""; // the box is checked again for the new patient
      warned.clear();
      if (hn) loadPatient(hn);
    }
    const codes = modules.list().map((m) => m.code); // follows the admin page and the gear
    const hasRefill = codes.includes(REFILL_MODULE);
    const refillWatch = codes.some((c) => REFILL_WATCH.includes(c));
    if (hasRefill !== bar.refill || refillWatch !== bar.refillWatch) {
      if (hasRefill && !bar.refill) void askRefillList(null);
      setBar({ refill: hasRefill, refillWatch });
    }
    void checkDrug();
  }, HN_POLL_MS);
  setInterval(() => bar.refill && void askRefillList(null), REFILL_LIST_MS);

  if (!w.isElevated()) log(`WARNING: not running as Administrator; saves in an elevated HOSxP are not seen${elevateFailed ? " (could not start the logon task; reinstall to fix its permissions)" : ""}`);
  // Say so on the top bar instead of failing silently (checked every few seconds: HOSxP may be restarted elevated).
  const checkBlind = () => {
    try {
      const blind = savesHidden();
      if (blind !== bar.blind) {
        log(blind ? "WARNING: HOSxP runs as Administrator, this agent does not: saves are not seen" : "saves visible again");
        setBar({ blind });
      }
    } catch (err) {
      log("elevation check failed", err);
    }
  };
  checkBlind();
  setInterval(checkBlind, 10_000);
  if (!(await checker.health())) log("WARNING: server not reachable at start");
  await modules.refresh();
  log(`modules from ${modules.source}: ${modules.list().map((m) => m.code).join(", ") || "(none)"}`);
  setInterval(() => void modules.refresh(), REFRESH_MS);

  const watcher = new SaveWatcher();
  // Save results show only on the top bar: the "บันทึก" badge (click = large panel). A result stays while its patient
  // is on screen; the HN poll above clears it when the user moves to another patient.
  // The save result belongs to the SAVED patient: HOSxP clears the screen right after F9, before the check returns.
  // It stays on the bar until the next save replaces it or the user presses "รับทราบ"; "ok" clears itself.
  const OK_CLEAR_MS = 15_000;
  let saveName: { hn: string; name: string | null } | null = null;
  const showSave = (ev: SaveEvent, state: AlertState | null) => {
    const at = ev.savedAt.toTimeString().slice(0, 5);
    const name = saveName && saveName.hn === ev.hn ? saveName.name : null;
    setBar({ save: state && { ...state, at, name } });
    if (state?.kind === "ok") {
      setTimeout(() => bar.save?.kind === "ok" && bar.save.at === at && bar.save.hn === ev.hn && setBar({ save: null }), OK_CLEAR_MS);
    }
  };
  watcher.on("save", async (saved) => {
    const ev = saved.hnDrawn ? { ...saved, hn: bar.hn } : saved; // the bar already shows who is open
    const mod = modules.pick(ev.form);
    log(`save trigger=${ev.trigger} form=${ev.form} hn=${ev.hn ? "yes" : "no"}${ev.visitRange ? ` visits=${ev.visitRange.from}..${ev.visitRange.to}` : ""} module=${mod?.code ?? "(none: not checked)"}`);
    if (!mod) return; // this machine does not check this HOSxP screen
    showSave(ev, { kind: "checking", hn: ev.hn, module: mod.label });
    if (ev.hn) {
      // the patient's name for the badge/panel (the screen no longer shows it); same call as the Authen badge
      const hn = ev.hn;
      saveName = { hn, name: bar.hn === hn && bar.authen.state === "ok" ? bar.authen.name : null };
      if (!saveName.name)
        void fetchAuthen(cfg, hn).then((a) => {
          if (saveName?.hn !== hn) return;
          saveName.name = a?.name ?? null;
          if (bar.save && bar.save.kind !== "error" && bar.save.hn === hn) setBar({ save: { ...bar.save, name: saveName.name } });
        });
    }
    const outcome = await checker.check({ module: mod.code, hn: ev.hn, savedAt: ev.savedAt, visitRange: ev.visitRange });
    if (outcome.kind === "cancelled") return; // a newer save took over
    if (outcome.kind === "denied") {
      // the admin changed this machine's modules since our last refresh: pick up the new list
      await modules.refresh();
    }
    const state = toAlert(mod.label, ev, outcome);
    log(`check result=${outcome.kind === "result" ? outcome.response.status : outcome.kind}`);
    showSave(ev, state);
    // the save may change the badges (Authen/close, RLU, opportunities): refetch while that patient is still on screen
    if (ev.hn && ev.hn === bar.hn) loadPatient(ev.hn);
  });
  watcher.start();
  // Ticking a lab in HOSxP that an RLU item says was already done within the guideline interval: warn before ordering.
  // Needs the hook started by watcher.start() above.
  const stopLabTicks = watchLabTicks({
    isHosxp: isHosxpWindow,
    getWarnItems: () =>
      bar.rlu.state === "ok"
        ? bar.rlu.items.filter((i) => i.warn).map((i) => ({ code: i.code, label: i.label, message: i.message, labNames: i.labNames ?? [] }))
        : [],
    onHit: (item, caption) => {
      log(`lab tick warning rule=${item.code}`);
      showWarning({ title: "RLU · ไม่ควรสั่งซ้ำ", hn: bar.hn, lines: [`• ${caption}`, item.message ?? `${item.label}: ตรวจแล้วภายในระยะตามแนวทาง RLU`] });
    },
  });
  app.on("before-quit", () => {
    stopLabTicks();
    watcher.stop();
  });
});

// background app: keep running when no panel window is open
app.on("window-all-closed", () => {});
