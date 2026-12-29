/**
 * Sign-in with MOPH Health ID + Provider ID (our own client, not PLK Health ID: that IdP does not pass on the
 * positions and hospitals we need). Flow:
 *   /login/sso      -> Health ID /oauth/redirect (state in a cookie)
 *   /auth/callback  -> code -> Health ID token -> Provider ID token -> Provider ID profile (this file)
 * Pure module apart from fetch (no server-only import), so node:test can load mapProfile.
 */

const env = process.env;
const uat = env.MOPH_ENV === "uat";
export const HEALTHID_URL = uat ? "https://uat-moph.id.th" : "https://moph.id.th";
export const PROVIDERID_URL = uat ? "https://uat-provider.id.th" : "https://provider.id.th";

const cfg = {
  healthId: env.HEALTHID_CLIENT_ID ?? "",
  healthSecret: env.HEALTHID_CLIENT_SECRET ?? "",
  providerId: env.PROVIDERID_CLIENT_ID ?? "",
  providerSecret: env.PROVIDERID_SECRET_KEY ?? "",
  // must equal the redirect URI registered with MOPH, e.g. http://10.10.10.159:85/auth/callback
  redirectUri: env.AUTH_PROVIDERID_REDIRECT_URI ?? "",
};
export const providerIdEnabled = Object.values(cfg).every(Boolean);
/** state + where to go afterwards, between /login/sso and /auth/callback */
export const STATE_COOKIE = "pid_state";

export const authorizeUrl = (state: string) =>
  `${HEALTHID_URL}/oauth/redirect?${new URLSearchParams({ client_id: cfg.healthId, redirect_uri: cfg.redirectUri, response_type: "code", state })}`;

/** Why a sign-in failed, for the log (never the profile). */
export class ProviderIdError extends Error {}

type Json = Record<string, unknown>;
async function call(url: string, init: RequestInit, step: string): Promise<{ status: number; body: Json }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  const body = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok && res.status !== 400) throw new ProviderIdError(`${step}: HTTP ${res.status}`);
  return { status: res.status, body };
}
const data = (b: Json) => (b.data ?? {}) as Json;

/** code (from Health ID) -> the Provider ID profile. Throws ProviderIdError; "no_provider_id" = the person has none. */
export async function fetchProfile(code: string): Promise<Json> {
  const t1 = await call(`${HEALTHID_URL}/api/v1/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: cfg.redirectUri, client_id: cfg.healthId, client_secret: cfg.healthSecret }),
  }, "healthid token");
  const healthToken = data(t1.body).access_token;
  if (t1.body.status !== "success" || typeof healthToken !== "string") throw new ProviderIdError("healthid token: no access_token");

  const t2 = await call(`${PROVIDERID_URL}/api/v1/services/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: cfg.providerId, secret_key: cfg.providerSecret, token_by: "Health ID", token: healthToken }),
  }, "providerid token");
  if (t2.status === 400 && /provider id/i.test(String(t2.body.message ?? ""))) throw new ProviderIdError("no_provider_id");
  const providerToken = data(t2.body).access_token;
  if (typeof providerToken !== "string") throw new ProviderIdError(`providerid token: HTTP ${t2.status}`);

  const p = await call(`${PROVIDERID_URL}/api/v1/services/profile`, {
    headers: { Authorization: `Bearer ${providerToken}`, "client-id": cfg.providerId, "secret-key": cfg.providerSecret },
  }, "providerid profile");
  const profile = data(p.body);
  if (p.status !== 200 || !Object.keys(profile).length) throw new ProviderIdError(`providerid profile: HTTP ${p.status}`);
  return profile;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The users row for a profile: provider_id is the person's Provider ID; organizations keep every hospital + position. */
export function mapProfile(p: Json) {
  const orgs = (Array.isArray(p.organization) ? p.organization : []).map((o: Json) => ({
    org_code: str(o?.hcode),
    org_name: str(o?.hname_th),
    job_position: str(o?.position),
  }));
  return {
    providerId: str(p.provider_id),
    pname: str(p.title_th),
    fname: str(p.firstname_th) ?? str(p.name_th) ?? "",
    lname: str(p.lastname_th) ?? "",
    jobPosition: orgs.find((o) => o.job_position)?.job_position ?? null,
    organizations: orgs,
  };
}
