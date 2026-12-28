/**
 * Drug labs: which of a visit's drugs an admin's drug text (e.g. "metformin") covers. Pure module (no server-only
 * import) so node:test and the client admin form (live match count) can load it.
 */

export type DrugRow = { name: string; strength?: string | null; generic_name: string | null };

// names here have double spaces ("AMOXYCILLIN  CAP"), so collapse both sides
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The text appears inside the drug's name or generic name, case-insensitively. Blank text matches nothing. */
export function drugMatches(text: string, d: DrugRow): boolean {
  const t = norm(text);
  return t !== "" && norm(`${d.name} ${d.generic_name ?? ""}`).includes(t);
}

/**
 * The visit's drugs matching `text` as display names "name strength", de-duplicated in visit order.
 * pending = only in HOSxP's drug box: a drug that is also saved is not pending.
 */
export function matchDrugs(text: string, drugs: (DrugRow & { pending: boolean })[]): { name: string; pending: boolean }[] {
  const out = new Map<string, boolean>();
  for (const d of drugs) {
    if (!drugMatches(text, d)) continue;
    // strength "-" = none set
    const name = `${d.name} ${d.strength?.trim() === "-" ? "" : (d.strength ?? "")}`.replace(/\s+/g, " ").trim();
    out.set(name, (out.get(name) ?? true) && d.pending);
  }
  return [...out].map(([name, pending]) => ({ name, pending }));
}
