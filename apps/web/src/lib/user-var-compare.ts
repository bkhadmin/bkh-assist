/**
 * HOSxP per-user settings (user_var: loginname, var_name, var_value), two users side by side. Some names hold
 * passwords or a phone number typed into a form: those values are never shown, only whether each user has one.
 */
export const SECRET_VAR = /pass|pwd|token|secret|phone|\bcid\b/i;

export type UserVar = { var_name: string; var_value: string | null };
export type CompareRow = { name: string; a: string | null; b: string | null; same: boolean; secret: boolean };

/** Rows must come oldest first: a name stored twice keeps its latest value. Sorted by name. */
export function compareVars(a: UserVar[], b: UserVar[]): CompareRow[] {
  const toMap = (rows: UserVar[]) => new Map(rows.map((r) => [r.var_name, r.var_value ?? ""]));
  const ma = toMap(a);
  const mb = toMap(b);
  const names = [...new Set([...ma.keys(), ...mb.keys()])].sort();
  return names.map((name) => {
    const va = ma.get(name) ?? null;
    const vb = mb.get(name) ?? null;
    const secret = SECRET_VAR.test(name);
    // a secret compares by "has one" only: equal values would tell that two people share a password
    const same = secret ? (va === null) === (vb === null) : va === vb;
    const mask = (v: string | null) => (v === null ? null : v === "" ? "" : "••• (ตั้งไว้)");
    return { name, a: secret ? mask(va) : va, b: secret ? mask(vb) : vb, same, secret };
  });
}

/** The form part of a name ("TDoctorWorkBenchQueueForm:AutoshowEMR1:CHECK" -> "TDoctorWorkBenchQueueForm"), "" when none. */
export const varGroup = (name: string) => (name.includes(":") ? name.slice(0, name.indexOf(":")) : "");
