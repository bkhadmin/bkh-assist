import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVars, varGroup } from "./user-var-compare.ts";

test("pairs names, keeps the latest duplicate, marks differences", () => {
  const rows = compareVars(
    [{ var_name: "B", var_value: "1" }, { var_name: "A", var_value: "x" }, { var_name: "A", var_value: "y" }],
    [{ var_name: "A", var_value: "y" }, { var_name: "C", var_value: null }],
  );
  assert.deepEqual(rows, [
    { name: "A", a: "y", b: "y", same: true, secret: false },
    { name: "B", a: "1", b: null, same: false, secret: false },
    { name: "C", a: null, b: "", same: false, secret: false },
  ]);
});

test("never shows a password or phone, and compares them by presence only", () => {
  const rows = compareVars(
    [{ var_name: "TMophAccountCenterLoginForm:PASSWORD", var_value: "s3cret" }, { var_name: "Form:phone", var_value: "0812345678" }],
    [{ var_name: "TMophAccountCenterLoginForm:PASSWORD", var_value: "other" }],
  );
  assert.deepEqual(rows[0], { name: "Form:phone", a: "••• (ตั้งไว้)", b: null, same: false, secret: true });
  assert.deepEqual(rows[1], { name: "TMophAccountCenterLoginForm:PASSWORD", a: "••• (ตั้งไว้)", b: "••• (ตั้งไว้)", same: true, secret: true });
  assert.ok(!JSON.stringify(rows).includes("s3cret") && !JSON.stringify(rows).includes("0812"));
});

test("groups by the form name", () => {
  assert.equal(varGroup("TDoctorWorkBenchQueueForm:AutoshowEMR1:CHECK"), "TDoctorWorkBenchQueueForm");
  assert.equal(varGroup("NO_506_REPORT"), "");
});
