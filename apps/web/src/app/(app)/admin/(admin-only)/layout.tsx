import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { auth } from "@/auth";

// Admin-only pages (modules, users, machines, opportunities). proxy.ts already redirects non-admins; this is the
// second check. The route group keeps their URLs. Grantable menus (lib/access-rules.ts) check their own right instead.
export default function AdminOnlyLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AdminOnly>{children}</AdminOnly>
    </Suspense>
  );
}

async function AdminOnly({ children }: { children: ReactNode }) {
  await connection(); // auth() uses crypto.getRandomValues: request time only (see user-menu.tsx)
  const session = await auth();
  if (session?.user.role !== "admin") redirect("/");
  return children;
}
