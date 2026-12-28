/** Lab lookups for the top bar (through the server; the agent never talks to HIS directly). */
import { AGENT_KEY_HEADER, ApiErrorSchema, RefillContextSchema, RefillListSchema, RefillNoticesSchema, type RefillNotices, AgentAuthenResponseSchema, AgentConfigResponseSchema, AgentServicePointResponseSchema, type AgentServicePointResponse, AgentOpportunitiesResponseSchema, AgentOpenVisitResponseSchema, AgentRluResponseSchema, AgentRduResponseSchema, type AgentRduResponse, AgentDrugLabResponseSchema, type DrugLabItem, type AgentAuthenResponse, type AgentOpportunitiesResponse, type AgentRluResponse } from "@bkh/shared";
import type { RefillCommand, RefillContactCommand, RefillListResult, RefillResult } from "../shared/alert-state";
import type { AgentConfig } from "./config";

/** RLU items of a patient (every active item, admin order, with its last 3 results); null when the server cannot answer. */
export async function fetchRlu(cfg: AgentConfig, hn: string): Promise<AgentRluResponse["items"] | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/rlu?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const parsed = AgentRluResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.items : null;
  } catch {
    return null;
  }
}

/**
 * RDU rules the patient's latest visit hits; with `drug` (text of HOSxP's drug box, not saved yet) that drug takes
 * part too (its hits carry drugs[].pending). Only the hits; null when the server cannot answer.
 */
export async function fetchRdu(cfg: AgentConfig, hn: string, drug?: string): Promise<AgentRduResponse["hits"] | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/rdu?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}${drug ? `&drug=${encodeURIComponent(drug)}` : ""}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const parsed = AgentRduResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.hits : null;
  } catch {
    return null;
  }
}

/**
 * Drug-lab items the patient's latest visit matches (a drug that needs its labs checked, with their last results); with
 * `drug` (text of HOSxP's drug box) that drug matches too (matched[].pending). null when the server cannot answer.
 */
export async function fetchDrugLab(cfg: AgentConfig, hn: string, drug?: string): Promise<DrugLabItem[] | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/drug-lab?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}${drug ? `&drug=${encodeURIComponent(drug)}` : ""}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const parsed = AgentDrugLabResponseSchema.safeParse(await res.json());
    return parsed.success && parsed.data.hn === hn ? parsed.data.items : null;
  } catch {
    return null;
  }
}

/** Opportunities (e.g. PP) of the patient's latest visit for this machine's modules; null when the server cannot answer. */
export async function fetchOpportunities(cfg: AgentConfig, hn: string): Promise<Pick<AgentOpportunitiesResponse, "items" | "all"> | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/opportunities?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const parsed = AgentOpportunitiesResponseSchema.safeParse(await res.json());
    return parsed.success ? { items: parsed.data.items, all: parsed.data.all } : null;
  } catch {
    return null;
  }
}

/** HN of the visit this PC opened last in HOSxP; null = none (or not certain), undefined when the server cannot answer. */
export async function fetchOpenHn(cfg: AgentConfig): Promise<string | null | undefined> {
  try {
    const url = `${cfg.serverUrl}/api/agent/open-visit?machine=${encodeURIComponent(cfg.machine)}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return undefined;
    const parsed = AgentOpenVisitResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.hn : undefined;
  } catch {
    return undefined;
  }
}

/** Authen Code status of the patient's latest visit; null when the server cannot answer. */
export async function fetchAuthen(cfg: AgentConfig, hn: string): Promise<Omit<AgentAuthenResponse, "hn"> | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/authen?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const parsed = AgentAuthenResponseSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    const { hn: _hn, ...rest } = parsed.data;
    return rest;
  } catch {
    return null;
  }
}

/** Unfinished refill plans of a patient; null when the server cannot answer (which is never "no plan"). */
export async function fetchRefillNotices(cfg: AgentConfig, hn: string): Promise<Omit<RefillNotices, "hn"> | null> {
  try {
    const url = `${cfg.serverUrl}/api/agent/refill-notice?hn=${encodeURIComponent(hn)}&machine=${encodeURIComponent(cfg.machine)}`;
    const res = await fetch(url, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const parsed = RefillNoticesSchema.safeParse(await res.json());
    return parsed.success && parsed.data.hn === hn ? { level: parsed.data.level, notices: parsed.data.notices } : null;
  } catch {
    return null;
  }
}

/** Refill panel: load the visit open on this PC (cmd null) or run an action on it. */
export async function refill(cfg: AgentConfig, hn: string, cmd: RefillCommand | null): Promise<RefillResult> {
  const r = await ask(cfg, "/api/agent/refill", { hn }, cmd, RefillContextSchema);
  return r.ok ? { ok: true, context: r.data } : r;
}

/** Due list panel: load the list (cmd null) or record a call. */
export async function refillList(cfg: AgentConfig, cmd: RefillContactCommand | null): Promise<RefillListResult> {
  const r = await ask(cfg, "/api/agent/refill-list", {}, cmd, RefillListSchema);
  return r.ok ? { ok: true, list: r.data } : r;
}

/** GET with `who` (cmd null), or POST cmd and `who`; the machine is added to both. Messages are shown as is. */
async function ask<T>(
  cfg: AgentConfig,
  path: string,
  who: Record<string, string>,
  cmd: object | null,
  schema: { safeParse(json: unknown): { success: true; data: T } | { success: false } },
): Promise<{ ok: true; data: T } | { ok: false; messages: string[] }> {
  const url = `${cfg.serverUrl}${path}`;
  const headers = { [AGENT_KEY_HEADER]: cfg.agentKey, "content-type": "application/json" };
  const signal = AbortSignal.timeout(15_000);
  try {
    const res = cmd
      ? await fetch(url, { method: "POST", headers, signal, body: JSON.stringify({ ...cmd, ...who, machine: cfg.machine }) })
      : await fetch(`${url}?${new URLSearchParams({ ...who, machine: cfg.machine })}`, { headers, signal });
    const json: unknown = await res.json();
    if (res.ok) {
      const parsed = schema.safeParse(json);
      if (parsed.success) return { ok: true, data: parsed.data };
    } else {
      const parsed = ApiErrorSchema.safeParse(json);
      const messages = parsed.success ? (parsed.data.issues ?? []).map((i) => i.message) : [];
      if (messages.length) return { ok: false, messages };
    }
    return { ok: false, messages: [`server ตอบกลับผิดพลาด (${res.status})`] };
  } catch {
    // after an action we cannot know whether the server did it
    return { ok: false, messages: ["เชื่อมต่อ server ไม่ได้", ...(cmd ? ["กดโหลดข้อมูลใหม่ก่อน เพื่อดูว่าบันทึกไปแล้วหรือยัง"] : [])] };
  }
}

/** The modules this machine may use and the one it uses; with `module`, first make that the machine's module. */
/** Before switching servers: does `url` answer as a bkh_assist server that accepts this machine's agent key? null = yes, else why not. */
export async function testServer(cfg: AgentConfig, url: string): Promise<string | null> {
  try {
    const res = await fetch(`${url}/api/agent/config?machine=${encodeURIComponent(cfg.machine)}`, { headers: { [AGENT_KEY_HEADER]: cfg.agentKey }, signal: AbortSignal.timeout(5000) });
    if (res.status === 401) return "server ไม่รับ agentKey ของเครื่องนี้";
    if (!res.ok) return `server ตอบกลับผิดพลาด (${res.status})`;
    return AgentConfigResponseSchema.safeParse(await res.json()).success ? null : "ที่อยู่นี้ไม่ใช่ server ของเตือนสติ";
  } catch {
    return "เชื่อมต่อที่อยู่นี้ไม่ได้";
  }
}

export async function servicePoint(cfg: AgentConfig, module?: string): Promise<AgentServicePointResponse | null> {
  try {
    const res = await fetch(`${cfg.serverUrl}/api/agent/service-point?machine=${encodeURIComponent(cfg.machine)}`, {
      method: module ? "POST" : "GET",
      headers: { [AGENT_KEY_HEADER]: cfg.agentKey, "content-type": "application/json" },
      body: module ? JSON.stringify({ machine: cfg.machine, module }) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const parsed = AgentServicePointResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
