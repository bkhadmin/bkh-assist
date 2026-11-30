import { REFILL_MODULE, RefillRequestSchema, type ApiError, type RefillContext } from "@bkh/shared";
import { isAgentAuthorized } from "@/lib/agent-auth";
import { machineConfig, touchMachine } from "@/lib/check-store";
import { RefillError } from "@/lib/refill/booking";
import { refillAction, refillContext } from "@/lib/refill/store";

const error = (status: number, code: string, messages: string[] = []) =>
  Response.json({ error: code, issues: messages.map((message) => ({ path: "", message })) } satisfies ApiError, { status });

/** Runs `work` for a machine an admin gave the pharmacy module. Unlike a save check, it never falls open. */
async function forPharmacy(machine: string, work: (machineId: number) => Promise<RefillContext>) {
  try {
    const machineId = await touchMachine(machine);
    if (machineId == null) return error(503, "assist_unavailable", ["ฐานข้อมูลเตือนสติใช้งานไม่ได้"]);
    const cfg = await machineConfig(machineId);
    if (!cfg.active || !cfg.modules.some((m) => m.code === REFILL_MODULE))
      return error(403, "module_not_enabled", ["เครื่องนี้ยังไม่ได้เปิดใช้งานเภสัชกรรม"]);
    return Response.json(await work(machineId));
  } catch (err) {
    if (err instanceof RefillError) return error(err.status, err.code, err.messages);
    // privacy: no HN/VN in the log
    console.error("[agent/refill] error", (err as { code?: string } | null)?.code ?? "unknown");
    return error(503, "assist_unavailable", ["ฐานข้อมูลเตือนสติใช้งานไม่ได้"]);
  }
}

/** GET /api/agent/refill?hn=<hn>&machine=<hostname> — the visit this PC has open in HOSxP, ready to be split. */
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
 * POST /api/agent/refill — save a plan, check that HOSxP has round 1's quantities, book its refills, or cancel it.
 * Only booking writes to HOSxP (off by default, see his-writer.ts); the pharmacist changes the quantities there.
 */
export async function POST(req: Request) {
  if (!isAgentAuthorized(req)) return error(401, "unauthorized");
  const parsed = RefillRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid_body", ["ข้อมูลที่ส่งมาไม่ถูกต้อง"]);
  return forPharmacy(parsed.data.machine, (machineId) => refillAction(parsed.data, machineId));
}
