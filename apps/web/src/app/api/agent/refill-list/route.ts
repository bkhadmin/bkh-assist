import { RefillContactRequestSchema } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { error, forPharmacy } from "@/lib/refill/access";
import { addContact, refillList } from "@/lib/refill/notices";

/** GET /api/agent/refill-list?machine=<hostname> — the refill plans the pharmacy has to act on. */
export async function GET(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const machine = new URL(req.url).searchParams.get("machine")?.trim() ?? "";
  if (!machine || machine.length > 100) return error(400, "invalid_machine");
  return forPharmacy(machine, refillList);
}

/** POST /api/agent/refill-list — save a call to a patient, then the new list. */
export async function POST(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const parsed = RefillContactRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid_body", ["ข้อมูลที่ส่งมาไม่ถูกต้อง"]);
  return forPharmacy(parsed.data.machine, (machineId) => addContact(parsed.data, machineId));
}
