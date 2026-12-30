import type { IconName } from "./icons";

/*
 * Sidebar menu. Add your module here:
 *   - a single page:  { label: "ชื่อเมนู", href: "/{module}", icon: "chart" }
 *   - a section with sub-pages (collapsible; a flyout when the sidebar is collapsed):
 *       { label: "ชื่อหมวด", icon: "folder", children: [{ label: "...", href: "/{module}" }] }
 * Icon names come from icons.tsx (add a new SVG there if none fits).
 * Admin pages (/admin/*) are not listed here: adminSection below is shown to admins only, in the sidebar and the profile menu.
 */

export type NavSubLink = { label: string; href: string };
export type NavLink = NavSubLink & { icon: IconName };
export type NavSection = { label: string; icon: IconName; children: NavSubLink[] };
export type NavItem = NavLink | NavSection;

export const navItems: NavItem[] = [{ label: "ภาพรวม", href: "/", icon: "home" }];

// Admin pages: shown to role "admin" only, in the sidebar (and its search) and the profile menu, and used by the
// topbar breadcrumb. Access itself is enforced by proxy.ts and the admin layout, not by hiding the link.
export const adminSection: NavSection = {
  label: "ผู้ดูแลระบบ",
  icon: "shield",
  children: [
    { label: "Module และกฎ", href: "/admin/modules" },
    { label: "ผู้ใช้", href: "/admin/users" },
    { label: "สิทธิ์เมนู", href: "/admin/access" },
    { label: "เครื่องที่ติดตั้ง agent", href: "/admin/machines" },
    { label: "เปรียบเทียบการตั้งค่า HOSxP", href: "/admin/user-compare" },
    { label: "โอกาสเพิ่มรายได้", href: "/admin/opportunities" },
    { label: "RLU (แล็บ)", href: "/admin/rlu" },
    { label: "แล็บของยา", href: "/admin/drug-lab" },
    { label: "RDU (ยา)", href: "/admin/rdu" },
    { label: "Refill (ยา)", href: "/admin/refill" },
  ],
};

// The adminSection links the user may open (all for admins; granted menus for others, lib/access.ts). The session is
// read on the server by UserMenu, whose ProfileMenu sets this. Hiding a link is cosmetic: pages and actions check rights.
let admin: string[] = [];
const listeners = new Set<() => void>();
export const sidebarAdmin = {
  get: () => admin,
  set(hrefs: string[]) {
    if (hrefs.join() === admin.join()) return;
    admin = hrefs;
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
