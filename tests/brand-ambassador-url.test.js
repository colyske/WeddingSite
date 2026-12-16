import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("Brand Ambassador has a canonical URL and preserves old referral links", () => {
  const config = JSON.parse(read("vercel.json"));
  const redirect = config.redirects.find(rule => rule.source === "/facilitator.html");
  assert.equal(redirect.destination, "/ba.html");
  assert.equal(redirect.permanent, true);
  assert.equal(redirect.preserveQueryParams, true);
  assert.match(read("ba.html"), /rel="canonical" href="https:\/\/www\.joinourwedding\.site\/ba\.html"/);
  assert.match(read("index.html"), /href="\/ba\.html"/);
  assert.match(read("footer.js"), /"\/ba\.html"/);
  assert.match(read("ba.html"), /ba\.js/);
});
