/**
 * Sign-in through the hospital's central login (bkhadmin/providerlogin). Its /api/apps/<appId>/launch POSTs a form
 * field `sso_token` to this app (/auth/sso): an HS256 JWT signed with its JWT_SECRET, issuer "providerlogin", audience
 * "web-apps", 15 minutes. Pure module (node:crypto only) so node:test can load it.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const env = process.env;
const base = (env.PROVIDERLOGIN_URL ?? "").replace(/\/+$/, "");
const appId = env.PROVIDERLOGIN_APP_ID ?? "";
const secret = env.PROVIDERLOGIN_JWT_SECRET ?? "";
export const providerLoginEnabled = Boolean(base && appId && secret);

/** Central login first, then its launch page for this app, which posts the token back to /auth/sso. */
export const launchUrl = () => `${base}/api/auth/login?${new URLSearchParams({ returnTo: `/api/apps/${encodeURIComponent(appId)}/launch` })}`;

export type SsoClaims = {
  sub: string;
  providerId?: string;
  titleTh?: string;
  firstnameTh?: string;
  lastnameTh?: string;
  hcode?: string;
  hnameTh?: string;
  position?: string;
  [k: string]: unknown;
};

const b64 = (s: string) => Buffer.from(s, "base64url");

/** The token's claims when it is genuine, unexpired and issued for this app; otherwise null. */
export function verifySsoToken(token: string, opts = { secret, appId }, now = Date.now()): SsoClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !opts.secret) return null;
  const [h, p, sig] = parts;
  try {
    if (JSON.parse(b64(h).toString()).alg !== "HS256") return null; // never "none" or another algorithm
    const want = createHmac("sha256", opts.secret).update(`${h}.${p}`).digest();
    const got = b64(sig);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const c = JSON.parse(b64(p).toString()) as SsoClaims & { exp?: number; nbf?: number; iss?: string; aud?: string | string[]; appId?: string; scope?: string };
    const t = now / 1000;
    if (typeof c.exp !== "number" || c.exp < t || (typeof c.nbf === "number" && c.nbf > t + 60)) return null;
    if (c.iss !== "providerlogin" || !(Array.isArray(c.aud) ? c.aud : [c.aud]).includes("web-apps")) return null;
    if (c.appId !== opts.appId || c.scope !== "app-access" || typeof c.sub !== "string" || !c.sub) return null;
    return c;
  } catch {
    return null;
  }
}
