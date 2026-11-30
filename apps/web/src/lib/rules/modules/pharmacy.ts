import { REFILL_MODULE } from "@bkh/shared";
import type { Module } from "../types";

/** งานเภสัชกรรม: turns on the agent's refill panel (api/agent/refill) on the pharmacy's machines. No save-check rules. */
export const Pharmacy: Module = { code: REFILL_MODULE, label: "งานเภสัชกรรม", rules: [] };
