import type { AgentAuthenResponse, ApiError } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { hisQuery } from "@/lib/his";

const error = (status: number, body: ApiError) => Response.json(body, { status });

/**
 * The patient's latest visit, for the agent's top bar (name, "ปิดสิทธิ" and "OFC" badges).
 * - authCode: NHSO authentication, visit_pttype.auth_code (EP…/PP…) on any of the visit's rights (older agents).
 * - close: NHSO "ปิดสิทธิ" (confirm privilege after the service), nhso_confirm_privilege — one row per vn
 *   (8,322 rows / 8,322 visits in 30 days); nhso_status 'Y' = closed, 'C' = cancelled (nhso_cancel_datetime set).
 *   Mostly UCS: on 2026-11-05, 391 of 707 UCS visits were closed, 0 of 53 OFC. Only these columns are read:
 *   never nhso_request_json (it carries the patient's CID).
 * - hipdata = pttype.hipdata_code of the visit's main right (UCS, OFC, SSS, LGO …).
 * Driven from patient (PRIMARY hn) so the name comes back even without a visit.
 * Proven on bkhosxp 2026-11-06: ovst ref on ix_hn (~100 rows per patient), visit_pttype PRIMARY,
 * nhso_confirm_privilege ref on vn (1 row).
 */
const SQL = `SELECT o.vn AS vn, TRIM(CONCAT(COALESCE(pt.pname, ''), COALESCE(pt.fname, ''), ' ', COALESCE(pt.lname, ''))) AS name,
    DATE_FORMAT(o.vstdate, '%Y-%m-%d') AS date,
    DATE_FORMAT(TIMESTAMP(o.vstdate, o.vsttime), '%Y-%m-%d %H:%i') AS visitAt,
    (SELECT TRIM(vp.auth_code) FROM visit_pttype vp WHERE vp.vn = o.vn AND TRIM(vp.auth_code) <> ''
     ORDER BY vp.pttype_number LIMIT 1) AS authCode,
    (SELECT p.hipdata_code FROM pttype p WHERE p.pttype = o.pttype) AS hipdata,
    c.nhso_status AS closeStatus, c.nhso_authen_code AS closeCode,
    DATE_FORMAT(c.nhso_response_datetime, '%Y-%m-%d %H:%i') AS closedAt,
    DATE_FORMAT(c.nhso_cancel_datetime, '%Y-%m-%d %H:%i') AS cancelledAt,
    c.nhso_total_amount AS total, c.nhso_privilege_amount AS privilege, c.nhso_cash_amount AS paid
  FROM patient pt
  LEFT JOIN ovst o ON o.vn = (SELECT v.vn FROM ovst v WHERE v.hn = pt.hn ORDER BY v.vstdate DESC, v.vsttime DESC LIMIT 1)
  LEFT JOIN nhso_confirm_privilege c ON c.nhso_confirm_privilege_id =
    (SELECT MAX(x.nhso_confirm_privilege_id) FROM nhso_confirm_privilege x WHERE x.vn = o.vn)
  WHERE pt.hn = ?`;

/**
 * Model 3: HOSxP's nondrugitems "model 3" on a visit; the drugs a partner pharmacy gives are ordered with qty 0.
 * Proven on bkhosxp 2026-12-29: 3 ms, ref on ix_icode|ix_hn rowid filter (~65 rows); drugs 1 ms, ref on ix_vn (~31 rows).
 */
// shortcut: the "model 3" icode is fixed, move it to a setting if HOSxP gets a second marker item
const MODEL3_ICODE = "3003424";
const MODEL3_VISIT = "SELECT vn, DATE_FORMAT(vstdate, '%Y-%m-%d') AS date FROM opitemrece WHERE hn = ? AND icode = ? ORDER BY vstdate DESC LIMIT 1";
/** The usage text as in refill DRUG_LINES: the dispense row's label lines win over the usage code's. */
const MODEL3_DRUGS = `SELECT o.hos_guid AS id, o.icode, TRIM(CONCAT(i.name, ' ', COALESCE(i.strength, ''))) AS drug, i.units,
    NULLIF(TRIM(CONCAT_WS(' ', COALESCE(NULLIF(p.usage_line1, ''), u.name1), COALESCE(NULLIF(p.usage_line2, ''), u.name2),
      COALESCE(NULLIF(p.usage_line3, ''), u.name3))), '') AS howto
  FROM opitemrece o
  JOIN drugitems i ON i.icode = o.icode
  LEFT JOIN drugusage u ON u.drugusage = o.drugusage
  LEFT JOIN opi_dispense p ON p.hos_guid = o.hos_guid
  WHERE o.vn = ? AND o.qty = 0
  ORDER BY i.name`;
type Model3Drug = { id: string; icode: string; drug: string; units: string | null; howto: string | null };

type Row = {
  vn: string | null;
  name: string | null;
  date: string | null;
  visitAt: string | null;
  authCode: string | null;
  hipdata: string | null;
  closeStatus: string | null;
  closeCode: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  total: number | string | null;
  privilege: number | string | null;
  paid: number | string | null;
};
const num = (v: number | string | null) => (v == null ? null : Number(v));

/** GET /api/agent/authen?hn=<hn> — the latest visit's NHSO status (authen, ปิดสิทธิ), right and the patient's name. */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, { error: "unauthorized" });
  const hn = new URL(req.url).searchParams.get("hn")?.trim() ?? "";
  if (!/^\d{1,9}$/.test(hn)) return error(400, { error: "invalid_hn" });
  try {
    const [[row], [m3]] = await Promise.all([
      hisQuery<Row>(SQL, [hn]),
      hisQuery<{ vn: string; date: string }>(MODEL3_VISIT, [hn, MODEL3_ICODE]),
    ]);
    const m3Drugs = m3 ? await hisQuery<Model3Drug>(MODEL3_DRUGS, [m3.vn]) : [];
    const body: AgentAuthenResponse = {
      hn,
      name: row?.name || null,
      visitDate: row?.date ? String(row.date) : null,
      visitAt: row?.visitAt ? String(row.visitAt) : null,
      authCode: row?.authCode ?? null,
      hipdata: row?.hipdata ?? null,
      close:
        row?.closeStatus === "Y" || row?.closeStatus === "C"
          ? {
              status: row.closeStatus === "Y" ? "closed" : "cancelled",
              code: row.closeCode ?? null,
              closedAt: row.closedAt ?? null,
              cancelledAt: row.cancelledAt ?? null,
              total: num(row.total),
              privilege: num(row.privilege),
              paid: num(row.paid),
            }
          : null,
      model3: m3
        ? {
            date: String(m3.date), latest: String(m3.vn) === String(row?.vn), drugs: m3Drugs.map((d) => d.drug),
            items: m3Drugs.map((d) => ({ id: String(d.id), icode: String(d.icode), name: d.drug, units: d.units ?? null, howto: d.howto ?? null })),
          }
        : null,
    };
    return Response.json(body);
  } catch (err) {
    // privacy: no HN in the log
    const cause = err instanceof Error ? (err.cause ?? err) : err;
    console.error("[agent/authen] HIS error", (cause as { code?: string } | null)?.code ?? "unknown");
    return error(502, { error: "his_unavailable" });
  }
}
