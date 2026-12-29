// Run: node --test --experimental-strip-types apps/web/src/lib/access-rules.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRights, menuOfPath } from "./access-rules.ts";

const row = (menu: string, v: boolean, a: boolean, e: boolean, personal = false) => ({ menu, can_view: v, can_add: a, can_edit: e, personal });

test("position rows grant view/add/edit, never delete; add or edit implies view", () => {
  const r = mergeRights([row("drug-lab", false, true, true)]);
  assert.deepEqual(r["drug-lab"], { view: true, add: true, edit: true, delete: false });
  assert.deepEqual(r.rdu, { view: false, add: false, edit: false, delete: false });
});

test("several positions are OR-ed; a user row replaces them for that menu only", () => {
  const rows = [row("rlu", true, false, false), row("rlu", false, false, true), row("drug-lab", true, true, true), row("drug-lab", true, false, false, true)];
  const r = mergeRights(rows);
  assert.deepEqual(r.rlu, { view: true, add: false, edit: true, delete: false });
  assert.deepEqual(r["drug-lab"], { view: true, add: false, edit: false, delete: false });
  assert.equal(mergeRights([row("rdu", true, true, true), row("rdu", false, false, false, true)]).rdu.view, false); // user deny
});

test("menuOfPath matches whole segments of grantable menus only", () => {
  assert.equal(menuOfPath("/admin/drug-lab"), "drug-lab");
  assert.equal(menuOfPath("/admin/rlu/new"), "rlu");
  assert.equal(menuOfPath("/admin/modules"), null);
  assert.equal(menuOfPath("/admin/drug-labx"), null);
  assert.equal(menuOfPath("/admin"), null);
});
