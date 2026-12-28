// Run: node --no-warnings --test apps/agent/src/renderer/lab-value.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

const { labNumber } = await import(new URL("./lab-value.ts", import.meta.url).href);

test("labNumber: plain numbers, bounds, and text that is not a number", () => {
  assert.deepEqual(labNumber("58.2"), { num: 58.2, bound: null });
  assert.deepEqual(labNumber(" 7 "), { num: 7, bound: null });
  assert.deepEqual(labNumber("-1.5"), { num: -1.5, bound: null });
  assert.deepEqual(labNumber("1,234"), { num: 1234, bound: null });
  assert.deepEqual(labNumber(">90"), { num: 90, bound: ">" });
  assert.deepEqual(labNumber("< 5"), { num: 5, bound: "<" });
  assert.deepEqual(labNumber(">=60"), { num: 60, bound: ">=" });
  assert.deepEqual(labNumber("≤0.5"), { num: 0.5, bound: "<=" });
  for (const x of ["neg", "2+", "", "Positive", "1.2.3", "5 mg", "hemolyzed"]) assert.equal(labNumber(x), null, x);
});
