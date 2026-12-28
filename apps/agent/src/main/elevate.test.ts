// Run: node --no-warnings --test apps/agent/src/main/elevate.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
const { AGAIN_MS, relaunchElevated } = (await import(new URL("./elevate.ts", import.meta.url).href)) as typeof import("./elevate");

test("asks the task once, then not again within AGAIN_MS", () => {
  const marker = join(mkdtempSync(join(tmpdir(), "elev-")), "sub", "try");
  let runs = 0;
  assert.equal(relaunchElevated(marker, () => runs++), true);
  assert.equal(relaunchElevated(marker, () => runs++), false);
  assert.equal(runs, 1);
  const old = (Date.now() - AGAIN_MS - 1000) / 1000;
  utimesSync(marker, old, old);
  assert.equal(relaunchElevated(marker, () => runs++), true);
  assert.equal(runs, 2);
});

test("keeps running when the task cannot be started", () => {
  const marker = join(mkdtempSync(join(tmpdir(), "elev-")), "try");
  assert.equal(relaunchElevated(marker, () => { throw new Error("no task"); }), false);
});
