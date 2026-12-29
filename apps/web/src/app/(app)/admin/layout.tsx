import type { ReactNode } from "react";

// No check here: admin-only pages sit in (admin-only)/ with an admin layout, and each grantable menu
// (drug-lab, rdu, rlu, refill) has a layout that needs its "view" right. proxy.ts is the first gate for both.
export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
