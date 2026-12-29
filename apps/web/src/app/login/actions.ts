"use server";

import { redirect } from "next/navigation";
import { safePath } from "@/lib/safe-path";

// Manual retry from /login (after an error or sign-out): the same start as the automatic one.
export async function ssoLogin(form: FormData) {
  redirect(`/login/sso?callbackUrl=${encodeURIComponent(safePath(form.get("callbackUrl")))}`);
}
