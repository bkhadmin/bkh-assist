import type { AgentOpenVisitResponse, ApiError } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { hisQuery } from "@/lib/his";
import { newestLock } from "@/lib/refill/give-rules";

const error = (status: number, body: ApiError) => Response.json(body, { status });

/** Visits HOSxP has open on this PC. Same join as OPEN_VISITS (lib/refill/sql.ts): ref vn_lock.lock_computer, eq_ref ovst. */
const LOCKS = `SELECT o.hn, l.lock_date_time AS lockedAt
  FROM vn_lock l JOIN ovst o ON o.vn = l.vn
  WHERE l.lock_computer = ?`;

/**
 * GET /api/agent/open-visit?machine=<hostname> — HN of the visit this PC opened last, for HOSxP screens that draw the
 * patient instead of showing the HN in a control (4.69.12.2). HOSxP can leave old locks behind: the newest one counts,
 * and hn is null when that cannot be told.
 */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, { error: "unauthorized" });
  const machine = new URL(req.url).searchParams.get("machine")?.trim() ?? "";
  if (!machine || machine.length > 100) return error(400, { error: "invalid_machine" });
  try {
    const locks = await hisQuery<{ hn: string; lockedAt: string | null }>(LOCKS, [machine]);
    return Response.json({ hn: newestLock(locks)?.hn ?? null } satisfies AgentOpenVisitResponse);
  } catch (err) {
    // privacy: no HN in the log
    const cause = err instanceof Error ? (err.cause ?? err) : err;
    console.error("[agent/open-visit] HIS error", (cause as { code?: string } | null)?.code ?? "unknown");
    return error(502, { error: "his_unavailable" });
  }
}
