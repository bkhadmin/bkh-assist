import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { STATE_COOKIE, authorizeUrl, providerIdEnabled } from "@/lib/providerid";
import { safePath } from "@/lib/safe-path";


// Starts the Health ID / Provider ID sign-in: remembers a random state (CSRF) and where to go afterwards in a short
// cookie that /auth/callback checks, then sends the browser to Health ID. proxy.ts sends a bare /login here, and the
// retry button on /login posts to ssoLogin, which redirects here too.
export async function GET(request: NextRequest) {
  if (!providerIdEnabled) return new Response(null, { status: 404 });
  const state = randomBytes(16).toString("hex");
  const back = safePath(request.nextUrl.searchParams.get("callbackUrl"));
  (await cookies()).set(STATE_COOKIE, JSON.stringify({ state, back }), {
    httpOnly: true,
    sameSite: "lax", // sent on the top-level redirect back from Health ID
    secure: request.nextUrl.protocol === "https:",
    path: "/auth/callback",
    maxAge: 600,
  });
  redirect(authorizeUrl(state));
}
