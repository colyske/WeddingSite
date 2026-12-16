import test from "node:test";
import assert from "node:assert/strict";
import { activityPage, activityPath, activityResult } from "../server/financial-activity.js";
test("large activity feeds stay bounded and do not lose the lookahead row", () => {
  const data = Array.from({ length: 100003 }, (_, id) => ({ id }));
  let seen = 0;
  for (let page = 0; page < Math.ceil(data.length / 50); page++) {
    const options = activityPage({ page, limit: 50 });
    const start = page * options.size;
    const result = activityResult(data.slice(start, start + options.size + 1), options);
    assert.equal(result.entries[0].id, seen);
    assert.ok(result.entries.length <= 50);
    seen += result.entries.length;
    assert.equal(result.hasMore, seen < data.length);
  }
  assert.equal(seen, data.length);
  assert.match(activityPath("550e8400-e29b-41d4-a716-446655440000", activityPage({ page: 2, limit: 50 })), /limit=51&offset=100$/);
});
