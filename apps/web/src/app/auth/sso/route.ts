import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { providerLoginEnabled } from "@/lib/providerlogin";

// The URL registered for this app in the central login (providerlogin): its launch page POSTs sso_token here.
// The "providerlogin" provider verifies the token and saves the user (auth.ts).
export async function POST(request: Request) {
  if (!providerLoginEnabled) return new Response(null, { status: 404 });
  const token = (await request.formData().catch(() => null))?.get("sso_token");
  if (typeof token !== "string" || !token) redirect("/login?error=sso");
  try {
    await signIn("providerlogin", { token, redirectTo: "/" });
  } catch (e) {
    if (!(e instanceof AuthError)) throw e; // success throws NEXT_REDIRECT, which must propagate
    redirect(`/login?error=${encodeURIComponent(e.type)}`);
  }
}
