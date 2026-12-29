import { timingSafeEqual } from "node:crypto";
import { AuthError } from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { signIn } from "@/auth";
import { safePath } from "@/lib/safe-path";
import { STATE_COOKIE } from "@/lib/providerid";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// The redirect URI registered with MOPH Health ID (AUTH_PROVIDERID_REDIRECT_URI). Checks the state from /login/sso,
// then lets Auth.js finish: the "providerid" provider exchanges the code (auth.ts, lib/providerid.ts).
export async function GET(request: NextRequest) {
  const jar = await cookies();
  const saved = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: "/auth/callback" });
  let s: { state?: unknown; back?: unknown } = {};
  try {
    s = saved ? JSON.parse(saved) : {};
  } catch {
    // tampered cookie: treated as missing
  }
  const q = request.nextUrl.searchParams;
  const state = q.get("state") ?? "";
  if (typeof s.state !== "string" || !same(s.state, state)) redirect("/login?error=state");
  const code = q.get("code");
  if (q.get("error") || !code) redirect("/login?error=denied");
  try {
    await signIn("providerid", { code, redirectTo: safePath(typeof s.back === "string" ? s.back : null) });
  } catch (e) {
    if (!(e instanceof AuthError)) throw e; // success throws NEXT_REDIRECT, which must propagate
    const detail = "code" in e && typeof e.code === "string" ? `&code=${encodeURIComponent(e.code)}` : "";
    redirect(`/login?error=${encodeURIComponent(e.type)}${detail}`);
  }
}
