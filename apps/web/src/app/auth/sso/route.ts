import { createHash } from "node:crypto";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { providerLoginEnabled } from "@/lib/providerlogin";

// The URL registered for this app in the central login (providerlogin). Its launch page POSTs sso_token here; its
// dashboard opens this URL with ?sso_token= instead. The "providerlogin" provider verifies the token (auth.ts).
export async function POST(request: Request) {
  const token = (await request.formData().catch(() => null))?.get("sso_token");
  return login(token);
}

export async function GET(request: Request) {
  return login(new URL(request.url).searchParams.get("sso_token"));
}

// A token in a URL stays in browser history and the nginx log, so each token signs in once.
// shortcut: in-memory, so it resets on restart and assumes one pm2 instance; move to the DB if we scale out.
const used = new Map<string, number>();
const TOKEN_LIFE_MS = 16 * 60 * 1000; // the central login issues 15-minute tokens

function firstUse(token: string) {
  const now = Date.now();
  for (const [k, t] of used) if (now - t > TOKEN_LIFE_MS) used.delete(k);
  const key = createHash("sha256").update(token).digest("hex");
  if (used.has(key)) return false;
  used.set(key, now);
  return true;
}

async function login(token: FormDataEntryValue | null | undefined) {
  if (!providerLoginEnabled) return new Response(null, { status: 404 });
  if (typeof token !== "string" || !token) redirect("/login?error=sso");
  if (!firstUse(token)) redirect("/login?error=sso_used");
  try {
    await signIn("providerlogin", { token, redirectTo: "/" });
  } catch (e) {
    if (!(e instanceof AuthError)) throw e; // success throws NEXT_REDIRECT, which must propagate
    redirect(`/login?error=${encodeURIComponent(e.type)}`);
  }
}
