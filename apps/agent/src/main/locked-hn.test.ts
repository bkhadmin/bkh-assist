// Run: node --test --experimental-strip-types apps/agent/src/main/locked-hn.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
const { ASK_MS, LockedHn, STALE_MS } = (await import(new URL("./locked-hn.ts", import.meta.url).href)) as typeof import("./locked-hn");

const tick = () => new Promise((r) => setImmediate(r));

test("asks at once, then every ASK_MS, and follows the open visit", async () => {
  let answer: string | null | undefined = "1", asked = 0;
  const l = new LockedHn(async () => (asked++, answer));
  assert.equal(l.current(0), undefined);
  await tick();
  assert.equal(l.current(1000), "1");
  assert.equal(asked, 1);
  answer = "2";
  l.current(ASK_MS);
  await tick();
  assert.equal(l.current(ASK_MS + 1), "2");
  answer = null;
  l.current(2 * ASK_MS);
  await tick();
  assert.equal(l.current(2 * ASK_MS + 1), null);
});

test("keeps the HN through a short failure, drops it after STALE_MS", async () => {
  let fail = false;
  const l = new LockedHn(async () => { if (fail) throw new Error("down"); return "1"; });
  l.current(0);
  await tick();
  fail = true;
  l.current(ASK_MS);
  await tick();
  assert.equal(l.current(ASK_MS + 1), "1");
  assert.equal(l.current(STALE_MS + 1), null);
});

test("an answer for a closed screen is ignored", async () => {
  const answers: ((hn: string) => void)[] = [];
  const l = new LockedHn(() => new Promise((r) => answers.push(r)));
  l.current(0);
  l.reset();
  assert.equal(l.current(1000), undefined);
  answers[0]("old");
  await tick();
  assert.equal(l.current(1001), undefined);
  answers[1]("new");
  await tick();
  assert.equal(l.current(1002), "new");
});
