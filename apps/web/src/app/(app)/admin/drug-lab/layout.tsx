import type { ReactNode } from "react";
import { MenuGuard } from "../menu-guard";

export default function Layout({ children }: { children: ReactNode }) {
  return <MenuGuard menu="drug-lab">{children}</MenuGuard>;
}
