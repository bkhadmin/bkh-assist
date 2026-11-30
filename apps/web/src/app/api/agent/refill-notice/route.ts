import { isAgentAuthorized } from "@/lib/agent-auth";
import { error, forMachine } from "@/lib/refill/access";
import { refillNotices } from "@/lib/refill/notices";

/**
 * GET /api/agent/refill-notice?hn=<hn>&machine=<hostname> — unfinished refill plans of the patient on screen. How much
 * a PC sees depends on its modules. Never reads HOSxP.
 */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const params = new URL(req.url).searchParams;
  const hn = params.get("hn")?.trim() ?? "";
  const machine = params.get("machine")?.trim() ?? "";
  if (!/^\d{1,9}$/.test(hn)) return error(400, "invalid_hn");
  if (!machine || machine.length > 100) return error(400, "invalid_machine");
  return forMachine(machine, (_, has) => refillNotices(hn, has));
}
