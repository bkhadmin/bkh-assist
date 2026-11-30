import "server-only";
import { REFILL_MODULE, type ApiError } from "@bkh/shared";
import { machineConfig, touchMachine } from "@/lib/check-store";
import { RefillError } from "./booking";

export const error = (status: number, code: string, messages: string[] = []) =>
  Response.json({ error: code, issues: messages.map((message) => ({ path: "", message })) } satisfies ApiError, { status });

/** Does this machine have the module: the machine and the module are switched on, and an admin assigned it. */
export type HasModule = (code: string) => boolean;

/** Runs `work` for a machine and answers with its result. Unlike a save check, it never falls open. */
export async function forMachine(machine: string, work: (machineId: number, has: HasModule) => Promise<unknown>): Promise<Response> {
  try {
    const machineId = await touchMachine(machine);
    if (machineId == null) return error(503, "assist_unavailable", ["ฐานข้อมูลเตือนสติใช้งานไม่ได้"]);
    const cfg = await machineConfig(machineId);
    return Response.json(await work(machineId, (code) => cfg.active && cfg.modules.some((m) => m.code === code)));
  } catch (err) {
    if (err instanceof RefillError) return error(err.status, err.code, err.messages);
    // privacy: no HN/VN in the log
    console.error("[agent/refill] error", (err as { code?: string } | null)?.code ?? "unknown");
    return error(503, "assist_unavailable", ["ฐานข้อมูลเตือนสติใช้งานไม่ได้"]);
  }
}

/** forMachine, only for a machine an admin gave the pharmacy module. */
export const forPharmacy = (machine: string, work: (machineId: number) => Promise<unknown>) =>
  forMachine(machine, async (machineId, has) => {
    if (!has(REFILL_MODULE)) throw new RefillError(403, "module_not_enabled", ["เครื่องนี้ยังไม่ได้เปิดใช้งานเภสัชกรรม"]);
    return work(machineId);
  });
