// Run: node --test --experimental-strip-types apps/web/src/lib/providerlogin.test.ts
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verifySsoToken } from "./providerlogin.ts";

const opts = { secret: "s3cret", appId: "bkh-assist" };
const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (payload: object, secret = opts.secret, header: object = { alg: "HS256", typ: "JWT" }) => {
  const hp = `${enc(header)}.${enc(payload)}`;
  return `${hp}.${createHmac("sha256", secret).update(hp).digest("base64url")}`;
};
const now = Date.UTC(2026, 11, 29);
const good = { sub: "acc1", providerId: "P1", appId: "bkh-assist", scope: "app-access", iss: "providerlogin", aud: "web-apps", exp: now / 1000 + 900 };

test("accepts a genuine token for this app", () => {
  assert.equal(verifySsoToken(sign(good), opts, now)?.providerId, "P1");
});

test("rejects forged, expired, foreign or unsigned tokens", () => {
  assert.equal(verifySsoToken(sign(good, "other"), opts, now), null);
  assert.equal(verifySsoToken(sign({ ...good, exp: now / 1000 - 1 }), opts, now), null);
  assert.equal(verifySsoToken(sign({ ...good, appId: "other-app" }), opts, now), null);
  assert.equal(verifySsoToken(sign({ ...good, aud: "x" }), opts, now), null);
  assert.equal(verifySsoToken(sign({ ...good, iss: "x" }), opts, now), null);
  assert.equal(verifySsoToken(`${enc({ alg: "none" })}.${enc(good)}.`, opts, now), null);
  assert.equal(verifySsoToken("garbage", opts, now), null);
  assert.equal(verifySsoToken(sign(good), { ...opts, secret: "" }, now), null);
});
