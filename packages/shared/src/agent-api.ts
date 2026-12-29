import { z } from "zod";

/**
 * Agent -> server contract for `POST /api/agent/check`.
 * Shared by apps/web (server) and the Windows agent (client).
 *
 * Privacy: these payloads must never carry patient names or CID.
 */

export const CheckRequestSchema = z.object({
  /** Machine identifier of the agent (hostname or enrolled machine id). */
  machine: z.string().trim().min(1).max(100),
  /** Module code enabled on that machine, e.g. "OPDVisitcheck". */
  module: z.string().trim().min(1).max(50),
  /** HN shown on the HOSxP screen when the user clicked save (optional). */
  hn: z.string().trim().min(1).max(20).optional(),
  /** VN, if the agent could read it directly (optional). */
  vn: z.string().trim().min(1).max(20).optional(),
  /** When the user clicked save, ISO 8601 with offset or Z, e.g. "2026-11-05T09:15:00+07:00". */
  savedAt: z.iso.datetime({ offset: true }),
  /**
   * The visit list's date filter behind a diagnosis-entry save (งานเวชระเบียน), "YYYY-MM-DD": with the HN it names the
   * visit when the save wrote nothing (no change), so the save time cannot. Older servers ignore it.
   */
  visitFrom: z.iso.date().optional(),
  visitTo: z.iso.date().optional(),
});
export type CheckRequest = z.infer<typeof CheckRequestSchema>;

export const CheckStatusSchema = z.enum(["ok", "missing", "ambiguous", "not_found"]);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

export const SeveritySchema = z.enum(["error", "warning"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const RuleResultSchema = z.object({
  code: z.string(),
  label: z.string(),
  passed: z.boolean(),
  severity: SeveritySchema,
});
export type RuleResult = z.infer<typeof RuleResultSchema>;

export const VisitCandidateSchema = z.object({
  vn: z.string(),
  hn: z.string(),
  /** Last update time of the visit as reported by HIS ("YYYY-MM-DD HH:mm:ss", HIS local time). */
  updatedAt: z.string(),
});
export type VisitCandidate = z.infer<typeof VisitCandidateSchema>;

/**
 * An add-on "opportunity" (e.g. the patient qualifies for a billable PP service) matched for this visit.
 * Separate from rule results: it never makes a check "missing", it is only shown as a hint at the point of care.
 */
export const OpportunitySchema = z.object({
  code: z.string(),
  /** e.g. "PP" */
  category: z.string(),
  /** message shown to staff, e.g. "คัดกรองมะเร็งปากมดลูก" */
  label: z.string(),
  /** baht: the admin manual price (e.g. an NHSO lump sum), else the sum of the HOSxP prices of its icodes; null/absent = neither set (agent endpoint only) */
  price: z.number().nullable().optional(),
  /** why it matched, derived from its conditions (agent endpoint; absent from older servers) */
  detail: z
    .object({
      /** e.g. "อายุ 62 ปี", "GA 30 สัปดาห์"; null = no age/GA condition */
      basis: z.string().nullable(),
      /** last done "YYYY-MM-DD"; null = never done; absent = the item has no history (days_since) condition */
      lastDone: z.string().nullable().optional(),
      /** deadline: a "YYYY-MM-DD" date (fiscal year end) or a text such as "ก่อนอายุครบ 71 ปี"; null = none */
      due: z.string().nullable(),
    })
    .optional(),
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

export const CheckResponseSchema = z.object({
  status: CheckStatusSchema,
  vn: z.string().optional(),
  hn: z.string().optional(),
  results: z.array(RuleResultSchema),
  candidates: z.array(VisitCandidateSchema).optional(),
  /** default [] so an agent keeps working against an older server */
  opportunities: z.array(OpportunitySchema).default([]),
});
export type CheckResponse = z.infer<typeof CheckResponseSchema>;

/** Error body returned with 4xx/5xx from agent endpoints. */
export const ApiErrorSchema = z.object({
  error: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * `GET /api/agent/config?machine=<hostname>`: the modules this machine checks, as set on the admin page.
 * The agent picks a module by the HOSxP form whose save button was pressed (`hosxpForm`).
 */
export const AgentModuleSchema = z.object({
  code: z.string(),
  label: z.string(),
  /** Delphi form class of the HOSxP screen, e.g. "TDoctorWorkBenchQueueManagerForm". */
  hosxpForm: z.string().nullable(),
});
export type AgentModule = z.infer<typeof AgentModuleSchema>;

export const AgentConfigResponseSchema = z.object({
  machine: z.string(),
  /** false = an admin switched this machine off: the agent checks nothing. */
  active: z.boolean(),
  modules: z.array(AgentModuleSchema),
});
export type AgentConfigResponse = z.infer<typeof AgentConfigResponseSchema>;

/**
 * `GET /api/agent/hba1c?hn=<hn>&machine=<hostname>`: the patient's last 3 reported HbA1c results, newest first.
 * Shown in the agent's top bar. Only date and value, never names/CID.
 */
export const HbA1cResultSchema = z.object({
  /** order date, "YYYY-MM-DD" (HIS local date) */
  date: z.string(),
  /** as reported by the lab, e.g. "6.8" */
  value: z.string(),
});
export const HbA1cResponseSchema = z.object({
  hn: z.string(),
  results: z.array(HbA1cResultSchema),
});
export type HbA1cResponse = z.infer<typeof HbA1cResponseSchema>;
/** Top bar light: green when the latest HbA1c was ordered at most this many days ago, red when older. */
export const HBA1C_MAX_AGE_DAYS = 90;

/**
 * `GET /api/agent/rlu?hn=<hn>&machine=<hostname>`: RLU (Rational Lab Use) items set in admin, for the top bar
 * "RLU" badge. Each item is a lab (one or more lab_items_code) with admin-defined conditions (same engine and
 * sources as opportunities); `warn` = its conditions match the patient's latest visit. The badge blinks when any
 * item warns. Only dates and values, never names/CID.
 */
export const RluResultSchema = z.object({
  /** order date, "YYYY-MM-DD" (HIS local date) */
  date: z.string(),
  /** as reported by the lab, e.g. "6.8" */
  value: z.string(),
  /** lab_items.lab_items_name of this result, e.g. "HbA1c" (an item may span several lab codes) */
  name: z.string(),
});
export const RluItemSchema = z.object({
  code: z.string(),
  /** e.g. "HbA1c" */
  label: z.string(),
  /** the item's conditions match the latest visit */
  warn: z.boolean(),
  /** admin text shown with a warning, e.g. "ไม่ได้ตรวจเกิน 90 วัน"; null = none set */
  message: z.string().nullable(),
  /** last 3 reported results of the item's lab codes, newest first */
  results: z.array(RluResultSchema),
  /** lab_items.lab_items_name of the item's lab codes, to match HOSxP lab-order captions; absent from older servers
   *  (optional, not .default([]): typed objects built without it, e.g. the agent's demo data, keep compiling) */
  labNames: z.array(z.string()).optional(),
});
export type RluItem = z.infer<typeof RluItemSchema>;
export const AgentRluResponseSchema = z.object({
  hn: z.string(),
  /** the visit the conditions were evaluated on; null = no visit */
  vn: z.string().nullable(),
  /** active items in admin order (every active item, warning or not) */
  items: z.array(RluItemSchema),
});
export type AgentRluResponse = z.infer<typeof AgentRluResponseSchema>;

/**
 * `GET /api/agent/rdu?hn=<hn>&machine=<hostname>[&drug=<text in HOSxP's "ชื่อยา / ค่าบริการ" box>]`:
 * RDU (Rational Drug Use, Service Plan RDU per-visit indicators) rules hit by the patient's latest visit.
 * With `drug`, that not-yet-saved drug (resolved to drugitems by name) takes part in every rule, so the agent can
 * warn before the order is saved. Only rule hits are returned. Never names/CID.
 */
export const RduDrugSchema = z.object({
  /** drugitems.name */
  name: z.string(),
  strength: z.string().nullable(),
  qty: z.number().nullable(),
  units: z.string().nullable(),
  /** drug usage text (drugusage name1..3) */
  howto: z.string().nullable(),
  /** the drug typed in the box, not saved yet */
  pending: z.boolean(),
});
export const RduHitSchema = z.object({
  /** rule code, e.g. "RDU.URI_ABX" */
  code: z.string(),
  /** e.g. "URI/หลอดลมอักเสบเฉียบพลัน ได้ยาปฏิชีวนะ" */
  label: z.string(),
  /** the criterion in words, e.g. "ICD-10 J00–J06, J20–J21 … ไม่ควรได้ยาปฏิชีวนะ (เป้าหมาย ≤ 20%)" */
  criteria: z.string(),
  /** the visit's drugs (and the pending one) that triggered the rule */
  drugs: z.array(RduDrugSchema),
  /** diagnosis codes behind the hit when no drug is involved (e.g. asthma without inhaled steroid) */
  dx: z.array(z.string()),
});
export type RduHit = z.infer<typeof RduHitSchema>;
export const AgentRduResponseSchema = z.object({
  hn: z.string(),
  /** the visit evaluated; null = no visit */
  vn: z.string().nullable(),
  /** the drug text resolved to a drug item (null = no `drug` given or not found) */
  pendingDrug: z.object({ icode: z.string(), name: z.string() }).nullable(),
  /** hits in rule order; with `drug`, includes hits from saved drugs too (the agent filters by `pending`) */
  hits: z.array(RduHitSchema),
});
export type AgentRduResponse = z.infer<typeof AgentRduResponseSchema>;

/** `GET /api/agent/opportunities?hn=<hn>&machine=<hostname>`: opportunities the patient's latest visit matches. */
export const AgentOpportunitiesResponseSchema = z.object({
  hn: z.string(),
  /** the visit that was evaluated; null = no visit, or no opportunity is switched on for this machine */
  vn: z.string().nullable(),
  items: z.array(OpportunitySchema),
  /** every item switched on for this machine, matched or not (price, no detail), so a panel can list them all; default [] for older servers */
  all: z.array(OpportunitySchema.pick({ code: true, category: true, label: true, price: true })).default([]),
});
export type AgentOpportunitiesResponse = z.infer<typeof AgentOpportunitiesResponseSchema>;

/**
 * `GET /api/agent/drug-lab?hn=<hn>&machine=<hostname>[&drug=<text in HOSxP's drug box>]`: for the top bar's drug-lab
 * badge. Admin items pair a drug (matched inside drugitems.name / generic_name) with labs; an item is returned only
 * when the patient's latest visit has a matching drug, saved or in the drug box, or the patient was given it within the
 * item's history months. Only drug names, dates and values.
 */
export const DrugLabResultSchema = z.object({
  /** order date, "YYYY-MM-DD" (HIS local date) */
  date: z.string(),
  /** as reported by the lab, e.g. "58.2" or ">90" */
  value: z.string(),
});
export const DrugLabLabSchema = z.object({
  code: z.string(),
  /** lab_items.lab_items_name, e.g. "eGFR" */
  name: z.string(),
  /** lab_items.lab_items_unit; null = none set */
  unit: z.string().nullable(),
  /** up to the item's result_count reported results, newest first */
  results: z.array(DrugLabResultSchema),
});
export const DrugLabItemSchema = z.object({
  id: z.number(),
  /** the admin's drug text, e.g. "metformin" */
  drug: z.string(),
  /**
   * the drugs that matched, e.g. "METFORMIN 500 mg."; pending = only in the drug box, not saved yet. When neither the
   * visit nor the drug box has it, the patient's drug history within the item's months: lastDate = "YYYY-MM-DD" given last
   */
  matched: z.array(z.object({ name: z.string(), pending: z.boolean(), lastDate: z.string().optional() })),
  labs: z.array(DrugLabLabSchema),
});
export type DrugLabItem = z.infer<typeof DrugLabItemSchema>;
export const AgentDrugLabResponseSchema = z.object({
  hn: z.string(),
  /** the patient's latest visit; null = none */
  vn: z.string().nullable(),
  /** matching active items, in admin order */
  items: z.array(DrugLabItemSchema),
});
export type AgentDrugLabResponse = z.infer<typeof AgentDrugLabResponseSchema>;

/** `GET /api/agent/open-visit?machine=<hostname>`: HN of the visit this PC opened last in HOSxP; null = none, or not certain. */
export const AgentOpenVisitResponseSchema = z.object({ hn: z.string().nullable() });
export type AgentOpenVisitResponse = z.infer<typeof AgentOpenVisitResponseSchema>;

/** `GET /api/agent/authen?hn=<hn>`: NHSO authentication (Authen Code) of the patient's latest visit. */
export const AgentAuthenResponseSchema = z.object({
  hn: z.string(),
  /** "นายสมชาย ใจดี" (pname fname lname), shown after the HN; null = HN not found. Never logged. */
  name: z.string().nullable().default(null),
  /** date of the latest visit, "YYYY-MM-DD"; null = the patient has no visit */
  visitDate: z.string().nullable(),
  /** visit date and time, "YYYY-MM-DD HH:mm" (HOSxP does not record when the Authen Code was requested) */
  visitAt: z.string().nullable(),
  /** NHSO Authen Code (EP…/PP…); null = not authenticated */
  authCode: z.string().nullable(),
  /** pttype.hipdata_code of the latest visit's main right, e.g. "UCS", "OFC" */
  hipdata: z.string().nullable(),
  /**
   * NHSO "ปิดสิทธิ" of the latest visit (nhso_confirm_privilege); null = not closed (or no visit).
   * Optional for servers older than the agent. Times "YYYY-MM-DD HH:mm"; amounts in baht.
   */
  close: z
    .object({
      status: z.enum(["closed", "cancelled"]),
      /** EP… code returned by NHSO */
      code: z.string().nullable(),
      closedAt: z.string().nullable(),
      cancelledAt: z.string().nullable(),
      total: z.number().nullable(),
      /** claimed from NHSO */
      privilege: z.number().nullable(),
      /** paid by the patient */
      paid: z.number().nullable(),
    })
    .nullable()
    .default(null),
  /**
   * Model 3 (drugs dispensed by a partner pharmacy): the patient's latest visit carrying HOSxP's "model 3" item.
   * latest = it is the latest visit; drugs = that visit's drugs ordered with qty 0 (the pharmacy gives them), as labels;
   * items = the same drugs in detail for the Model 3 panel (empty from servers before agent 691229.2.0).
   * null = never Model 3. Optional for servers older than the agent.
   */
  model3: z
    .object({
      date: z.string(),
      latest: z.boolean(),
      drugs: z.array(z.string()),
      items: z
        .array(z.object({ id: z.string(), icode: z.string(), name: z.string(), units: z.string().nullable(), howto: z.string().nullable() }))
        .default([]),
    })
    .nullable()
    .default(null),
});
export type AgentAuthenResponse = z.infer<typeof AgentAuthenResponseSchema>;

/** `GET|POST /api/agent/service-point`: the module ("จุดบริการ") this machine checks, set from the agent. */
export const AgentServicePointResponseSchema = z.object({
  machine: z.string(),
  /** false = an admin switched this machine off */
  active: z.boolean(),
  modules: z.array(z.object({ code: z.string(), label: z.string(), description: z.string().nullable() })),
  selected: z.array(z.string()),
});
export type AgentServicePointResponse = z.infer<typeof AgentServicePointResponseSchema>;
export const AgentServicePointRequestSchema = z.object({
  machine: z.string().trim().min(1).max(100),
  module: z.string().trim().min(1).max(50),
});

/** Header carrying the agent key. */
export const AGENT_KEY_HEADER = "x-agent-key";
