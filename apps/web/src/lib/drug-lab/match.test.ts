// Run: node --test --experimental-strip-types apps/web/src/lib/drug-lab/match.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { drugMatches, matchDrugs } from "./match.ts";

test("drugMatches: inside name or generic name, case-insensitive, spaces collapsed", () => {
  assert.equal(drugMatches("metformin", { name: "GLUCOPHAGE", generic_name: "METFORMIN" }), true);
  assert.equal(drugMatches("Metformin HCL", { name: "Metformin  HCL ( ยาเดิม )", generic_name: null }), true);
  assert.equal(drugMatches(" amoxycillin cap ", { name: "AMOXYCILLIN  CAP", generic_name: "AMOXICILLIN" }), true);
  assert.equal(drugMatches("metformin", { name: "LOSARTAN TAB", generic_name: "LOSARTAN" }), false);
  assert.equal(drugMatches("  ", { name: "LOSARTAN TAB", generic_name: "LOSARTAN" }), false);
});

test("matchDrugs: display names de-duplicated in visit order; saved beats pending", () => {
  const drugs = [
    { name: "LOSARTAN TAB", strength: "50 mg.", generic_name: "LOSARTAN", pending: false },
    { name: "METFORMIN", strength: "500 mg.", generic_name: "METFORMIN", pending: true },
    { name: "Metformin HCL", strength: "850 mg.", generic_name: "METFORMIN", pending: true },
    { name: "METFORMIN", strength: "500 mg.", generic_name: "METFORMIN", pending: false },
    { name: "GLUCOPHAGE  XR", strength: "-", generic_name: "metformin", pending: false },
  ];
  assert.deepEqual(matchDrugs("metformin", drugs), [
    { name: "METFORMIN 500 mg.", pending: false },
    { name: "Metformin HCL 850 mg.", pending: true },
    { name: "GLUCOPHAGE XR", pending: false },
  ]);
  assert.deepEqual(matchDrugs("insulin", drugs), []);
});
