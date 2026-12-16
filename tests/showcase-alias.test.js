import test from "node:test";
import assert from "node:assert/strict";
import { SHOWCASE_SLUG, LEGACY_SHOWCASE_SLUG, isShowcase, currentShowcase } from "../server/showcase.js";
import guestHandler from "../api/guest.js";

test("showcase aliases share the read-only fixture and canonical address", () => {
  assert.equal(SHOWCASE_SLUG, "ladyandgent");
  assert.equal(LEGACY_SHOWCASE_SLUG, "showcase-wedding");
  assert.ok(isShowcase(SHOWCASE_SLUG) && isShowcase(LEGACY_SHOWCASE_SLUG));
  assert.equal(currentShowcase().slug, SHOWCASE_SLUG);
  assert.equal(isShowcase("another-wedding"), false);
});
test("old showcase host redirects with referral and other query parameters intact", async () => {
  const res = { headers: {}, statusCode: 200, status(n) { this.statusCode = n; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end() {} };
  await guestHandler({ method: "GET", query: { action: "page", cf: "ab12", client_ref: "legacy", ref: "abc" },
    headers: { host: "showcase-wedding.joinourwedding.site" } }, res);
  assert.equal(res.statusCode, 308);
  const url = new URL(res.headers.location);
  assert.equal(url.hostname, "ladyandgent.joinourwedding.site");
  assert.equal(url.searchParams.get("cf"), "ab12");
  assert.equal(url.searchParams.get("client_ref"), "legacy");
  assert.equal(url.searchParams.get("ref"), "abc");
  assert.equal(url.searchParams.has("action"), false);
});
