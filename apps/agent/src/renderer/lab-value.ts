/** A lab result as a number for the trend chart: "58.2" -> 58.2, ">90" -> 90 with bound ">"; null = not a number ("neg", "2+"). */
export type LabNumber = { num: number; bound: "<" | ">" | "<=" | ">=" | null };

export function labNumber(value: string): LabNumber | null {
  const m = /^(<=|>=|<|>|≤|≥)?\s*(-?\d+(?:\.\d+)?)$/.exec(value.trim().replace(/(\d),(?=\d{3}\b)/g, "$1"));
  if (!m) return null;
  const bound = m[1] === "≤" ? "<=" : m[1] === "≥" ? ">=" : ((m[1] ?? null) as LabNumber["bound"]);
  return { num: Number(m[2]), bound };
}
