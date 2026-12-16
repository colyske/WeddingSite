import test from "node:test";
import assert from "node:assert/strict";
import { nairobiDay, nextEditorialArticle, validateArticle } from "../server/journal-publisher.js";

test("publishing day follows Nairobi midnight", () => {
  assert.equal(nairobiDay(new Date("2026-12-16T22:00:00Z")), "2026-12-17");
});

test("editorial articles pass validation and do not repeat", () => {
  const first = nextEditorialArticle([], "2026-12-16");
  assert.ok(validateArticle(first));
  assert.equal(validateArticle(first, [first]), false);
  const second = nextEditorialArticle([first], "2026-12-17");
  assert.notEqual(second.slug, first.slug);
  assert.ok(validateArticle(second, [first]));
});

test("unsafe and incomplete drafts are rejected", () => {
  const article = nextEditorialArticle([], "2026-12-16");
  assert.equal(validateArticle({ ...article, title: "<script>alert(1)</script>" }), false);
  assert.equal(validateArticle({ ...article, sections: [] }), false);
  assert.equal(validateArticle({ ...article, slug: "../escape" }), false);
});
