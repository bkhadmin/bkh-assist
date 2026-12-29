import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { myRights, type Action, type MenuKey } from "@/lib/access";

// Layout body of a grantable admin menu: needs the "view" right on it (admins have every right).
// proxy.ts lets signed-in non-admins through to these paths only; this is the real check.
export function MenuGuard({ menu, children }: { menu: MenuKey; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Check menu={menu}>{children}</Check>
    </Suspense>
  );
}

async function Check({ menu, children }: { menu: MenuKey; children: ReactNode }) {
  await connection();
  if (!(await myRights())[menu].view) redirect("/");
  return children;
}

/** Renders children only when the user has `action` on `menu` (e.g. the add button). */
export function IfAllowed({ menu, action, children }: { menu: MenuKey; action: Action; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Allowed menu={menu} action={action}>
        {children}
      </Allowed>
    </Suspense>
  );
}

async function Allowed({ menu, action, children }: { menu: MenuKey; action: Action; children: ReactNode }) {
  await connection();
  return (await myRights())[menu][action] ? children : null;
}

/**
 * Disables every input and button inside when `editable` is false (view-only users). The actions check the right
 * again on the server; this only keeps the page honest.
 */
export function Editable({ editable, note = false, children }: { editable: boolean; note?: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={!editable} className="min-w-0">
      {!editable && note && <p className="mb-3 text-sm text-muted">คุณมีสิทธิ์ดูอย่างเดียว</p>}
      {children}
    </fieldset>
  );
}
