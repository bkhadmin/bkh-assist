// Pure RBAC rules (no DB, no session), shared by access.ts, proxy.ts and the admin pages.

/** Admin menus that non-admins can be granted (RBAC). Every other /admin page stays admin-only. */
export const MENUS = [
  { key: "drug-lab", label: "แล็บของยา", href: "/admin/drug-lab" },
  { key: "rdu", label: "RDU (ยา)", href: "/admin/rdu" },
  { key: "rlu", label: "RLU (แล็บ)", href: "/admin/rlu" },
  { key: "refill", label: "Refill (ยา)", href: "/admin/refill" },
] as const;
export type MenuKey = (typeof MENUS)[number]["key"];
export type Right = { view: boolean; add: boolean; edit: boolean; delete: boolean };
export type Rights = Record<MenuKey, Right>;
export type Action = keyof Right;

export const isMenuKey = (v: string): v is MenuKey => MENUS.some((m) => m.key === v);

/** The grantable menu a path belongs to (/admin/drug-lab/12 -> "drug-lab"), or null. Used by proxy.ts too. */
export function menuOfPath(pathname: string): MenuKey | null {
  const m = /^\/admin\/([^/]+)/.exec(pathname);
  return m && isMenuKey(m[1]) ? m[1] : null;
}

export const none = (): Right => ({ view: false, add: false, edit: false, delete: false });
export const all = (): Right => ({ view: true, add: true, edit: true, delete: true });
export const build = (f: () => Right) => Object.fromEntries(MENUS.map((m) => [m.key, f()])) as Rights;

export type Row = { menu: string; can_view: boolean; can_add: boolean; can_edit: boolean; personal: boolean };

/**
 * Pure merge: a user row for a menu replaces that menu's position rows; position rows (several positions) are OR-ed.
 * Add or edit implies view. Delete is admin-only, never granted here.
 */
export function mergeRights(rows: Row[]): Rights {
  const rights = build(none);
  for (const key of Object.keys(rights) as MenuKey[]) {
    const mine = rows.filter((r) => r.menu === key);
    const personal = mine.filter((r) => r.personal);
    const use = personal.length ? personal : mine;
    const add = use.some((r) => r.can_add);
    const edit = use.some((r) => r.can_edit);
    rights[key] = { view: add || edit || use.some((r) => r.can_view), add, edit, delete: false };
  }
  return rights;
}
