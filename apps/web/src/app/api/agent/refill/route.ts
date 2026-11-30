import { RefillRequestSchema } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { error, forPharmacy } from "@/lib/refill/access";
import { refillAction, refillContext } from "@/lib/refill/store";

/** GET /api/agent/refill?hn=<hn>&machine=<hostname> — the visit this PC has open in HOSxP, ready to be split or given. */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const params = new URL(req.url).searchParams;
  const hn = params.get("hn")?.trim() ?? "";
  const machine = params.get("machine")?.trim() ?? "";
  if (!/^\d{1,9}$/.test(hn)) return error(400, "invalid_hn");
  if (!machine || machine.length > 100) return error(400, "invalid_machine");
  return forPharmacy(machine, () => refillContext(machine, hn));
}

/**
 * POST /api/agent/refill — save a plan, check that HOSxP has round 1's quantities, book its refills, or cancel it; in
 * a later visit, record what was given from a plan, or remove that record.
 * Only booking writes to HOSxP (off by default, see his-writer.ts); the pharmacist changes and orders the drugs there.
 */
export async function POST(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const parsed = RefillRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid_body", ["ข้อมูลที่ส่งมาไม่ถูกต้อง"]);
  return forPharmacy(parsed.data.machine, (machineId) => refillAction(parsed.data, machineId));
}
