import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
test("public ambassador copy uses the current programme name", () => {
  const html = read("ba.html").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ");
  assert.doesNotMatch(html, /\bfacilitators?\b/i);
  assert.match(html, /Brand Ambassador Programme/);
  assert.match(read("facilitator-payouts.js"), /Brand Ambassador manual M-Pesa payouts/);
  assert.match(read("server/referrals.js"), /Activate your Brand Ambassador Dashboard/);
});
