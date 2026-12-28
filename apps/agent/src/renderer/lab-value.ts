/** A lab result as a number for the trend chart: "58.2" -> 58.2, ">90" -> 90 with bound ">"; null = not a number ("neg", "2+"). */
export type LabNumber = { num: number; bound: "<" | ">" | "<=" | ">=" | null };

export function labNumber(value: string): LabNumber | null {
  const m = /^(<=|>=|<|>|≤|≥)?\s*(-?\d+(?:\.\d+)?)$/.exec(value.trim().replace(/(\d),(?=\d{3}\b)/g, "$1"));
  if (!m) return null;
  const bound = m[1] === "≤" ? "<=" : m[1] === "≥" ? ">=" : ((m[1] ?? null) as LabNumber["bound"]);
  return { num: Number(m[2]), bound };
}

/**
 * Change from the previous result as a percentage, e.g. "▲ 12.3%", "▼ 5.1%", "0%"; null when either is not an exact
 * number (">90" is not) or the previous one is 0.
 */
export function labChange(value: string, previous: string | undefined): string | null {
  const cur = labNumber(value);
  const prev = previous === undefined ? null : labNumber(previous);
  if (!cur || !prev || cur.bound || prev.bound || prev.num === 0) return null;
  const pct = Math.round(((cur.num - prev.num) / Math.abs(prev.num)) * 1000) / 10;
  return pct > 0 ? `▲ ${pct}%` : pct < 0 ? `▼ ${-pct}%` : "0%";
}
