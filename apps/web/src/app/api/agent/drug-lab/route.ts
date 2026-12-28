import type { AgentDrugLabResponse, ApiError, DrugLabItem } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { assistQuery } from "@/lib/assist";
import { touchMachine } from "@/lib/check-store";
import { matchDrugs, matchHistory } from "@/lib/drug-lab/match";
import { hisQuery } from "@/lib/his";
import { PENDING_DRUG, normalizeDrugText } from "@/lib/rdu/rules";

const error = (status: number, body: ApiError) => Response.json(body, { status });

/** The patient's latest visit. Proven on bkhosxp 2026-11-06: ref on ovst.ix_hn (~100 rows per patient). */
const LATEST_VISIT = "SELECT vn FROM ovst WHERE hn = ? ORDER BY vstdate DESC, vsttime DESC LIMIT 1";

/**
 * The patient's drugs given within the last ? months, one row per drug with the day given last. Proven on bkhosxp
 * 2026-12-28 (12 months, patients with ~1,700 opitemrece rows): 45–56 ms cold, 7 ms warm, ref on opitemrece.ix_hn,
 * eq_ref on drugitems PRIMARY.
 */
const HISTORY = `SELECT d.name, d.strength, d.generic_name, DATE_FORMAT(MAX(o.vstdate), '%Y-%m-%d') AS last
  FROM opitemrece o JOIN drugitems d ON d.icode = o.icode
  WHERE o.hn = ? AND o.vstdate >= CURDATE() - INTERVAL ? MONTH
  GROUP BY o.icode`;

/** "YYYY-MM-DD" `months` months before today (server local date). */
const monthsAgo = (months: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * The visit's drugs: saved in opitemrece, plus the drug-box icode as pending ('' = none, joins nothing), same as
 * the RDU rules. Proven on bkhosxp 2026-12-28: 1–4 ms, ref on opitemrece.ix_vn (~40 rows), eq_ref on drugitems PRIMARY.
 */
const VISIT_DRUGS = `SELECT d.name, d.strength, d.generic_name, o.pending
  FROM (SELECT icode, 0 AS pending FROM opitemrece WHERE vn = ? UNION ALL SELECT ?, 1) o
  JOIN drugitems d ON d.icode = o.icode`;

/**
 * Last `rn` reported results per lab code of one patient, newest first; the route keeps each item's result_count.
 * Reported = confirm_report 'Y' and a value, same as /api/agent/rlu. Proven on bkhosxp 2026-12-28 (codes 921, 78,
 * rn <= 5): 3–5 ms (~180 ms on a cold cache), ref on lab_head.hn (~135 rows per patient), ref on lab_order PRIMARY, then
 * ROW_NUMBER over a few hundred rows.
 */
const RESULTS = (n: number) => `SELECT code, date, value FROM (
    SELECT lo.lab_items_code AS code, DATE_FORMAT(h.order_date, '%Y-%m-%d') AS date, TRIM(lo.lab_order_result) AS value,
           h.order_date, h.order_time,
           ROW_NUMBER() OVER (PARTITION BY lo.lab_items_code ORDER BY h.order_date DESC, h.order_time DESC) AS rn
    FROM lab_head h
    JOIN lab_order lo ON lo.lab_order_number = h.lab_order_number AND lo.lab_items_code IN (${Array(n).fill("?").join(", ")})
    WHERE h.hn = ? AND h.confirm_report = 'Y' AND TRIM(lo.lab_order_result) <> ''
  ) t WHERE rn <= ? ORDER BY order_date DESC, order_time DESC`;

/** Names and units of the labs. Proven on bkhosxp 2026-12-28 (2 codes): 2 ms, range on lab_items ix_code_tmlt. */
const LABS = (n: number) => `SELECT lab_items_code AS code, TRIM(lab_items_name) AS name, NULLIF(TRIM(lab_items_unit), '') AS unit
  FROM lab_items WHERE lab_items_code IN (${Array(n).fill("?").join(", ")})`;

type ItemRow = { id: string | number; drug: string; lab_codes: string[]; result_count: number; history_months: number };
type DrugRow = { name: string; strength: string | null; generic_name: string | null; pending: number | string };
type LabRow = { code: string | number; name: string | null; unit: string | null };
type ResultRow = { code: string | number; date: string; value: string };

/**
 * GET /api/agent/drug-lab?hn=<hn>&machine=<hostname>[&drug=<text in HOSxP's drug box>] — for the agent's drug-lab
 * badge: active items (/admin/drug-lab) whose drug is in the patient's latest visit, saved or in the drug box, with
 * each lab's last result_count reported results.
 */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, { error: "unauthorized" });
  const params = new URL(req.url).searchParams;
  const hn = params.get("hn")?.trim() ?? "";
  const machine = params.get("machine")?.trim() ?? "";
  const drugText = normalizeDrugText(params.get("drug") ?? "");
  if (!/^\d{1,9}$/.test(hn)) return error(400, { error: "invalid_hn" });
  if (!machine || machine.length > 100) return error(400, { error: "invalid_machine" });

  const machineId = await touchMachine(machine);
  if (machineId == null) return error(503, { error: "assist_unavailable" });
  let defs: ItemRow[];
  try {
    defs = await assistQuery<ItemRow>("SELECT id, drug, lab_codes, result_count, history_months FROM drug_lab_items WHERE is_active ORDER BY drug, id");
  } catch {
    return error(503, { error: "assist_unavailable" });
  }
  if (!defs.length) return Response.json({ hn, vn: null, items: [] } satisfies AgentDrugLabResponse);

  try {
    const [[visit], [pending]] = await Promise.all([
      hisQuery<{ vn: string }>(LATEST_VISIT, [hn]),
      drugText ? hisQuery<{ icode: string }>(PENDING_DRUG, [drugText]) : [],
    ]);
    if (!visit) return Response.json({ hn, vn: null, items: [] } satisfies AgentDrugLabResponse);
    const vn = String(visit.vn);
    const months = Math.max(...defs.map((d) => d.history_months));
    const [visitDrugs, history] = await Promise.all([
      hisQuery<DrugRow>(VISIT_DRUGS, [vn, pending ? String(pending.icode) : ""]),
      months > 0 ? hisQuery<DrugRow & { last: string }>(HISTORY, [hn, months]) : [],
    ]);
    // pending may come back as a string (bigNumberStrings)
    const drugs = visitDrugs.map((d) => ({ ...d, pending: Number(d.pending) === 1 }));
    // the visit (or the drug box) first; the drug history only when neither has the drug
    const hits = defs
      .map((d) => {
        const now = matchDrugs(d.drug, drugs);
        return { d, matched: now.length || !d.history_months ? now : matchHistory(d.drug, history, monthsAgo(d.history_months)) };
      })
      .filter((x) => x.matched.length);
    if (!hits.length) return Response.json({ hn, vn, items: [] } satisfies AgentDrugLabResponse);

    const codes = [...new Set(hits.flatMap((x) => x.d.lab_codes))];
    const max = Math.max(...hits.map((x) => x.d.result_count));
    const [results, labs] = await Promise.all([
      hisQuery<ResultRow>(RESULTS(codes.length), [...codes, hn, max]),
      hisQuery<LabRow>(LABS(codes.length), codes),
    ]);

    const items: DrugLabItem[] = hits.map(({ d, matched }) => ({
      id: Number(d.id),
      drug: d.drug,
      matched,
      labs: d.lab_codes.map((code) => {
        const lab = labs.find((l) => String(l.code) === code);
        return {
          code,
          name: lab?.name || code,
          unit: lab?.unit ?? null,
          // rows are newest first
          results: results
            .filter((r) => String(r.code) === code)
            .slice(0, d.result_count)
            .map((r) => ({ date: String(r.date), value: String(r.value) })),
        };
      }),
    }));
    const body: AgentDrugLabResponse = { hn, vn, items };
    return Response.json(body);
  } catch (err) {
    // privacy: no HN in the log
    const cause = err instanceof Error ? (err.cause ?? err) : err;
    console.error("[agent/drug-lab] error", (cause as { code?: string } | null)?.code ?? "unknown");
    return error(502, { error: "his_unavailable" });
  }
}
