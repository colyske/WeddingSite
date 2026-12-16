import test from "node:test";
import assert from "node:assert/strict";
import { activityPage, activityPath, activityResult, validWeddingId } from "../server/financial-activity.js";
import finance from "../api/finance.js";

const id = "550e8400-e29b-41d4-a716-446655440000";
test("activity pagination is bounded and selects only the requested wedding", () => {
  assert.ok(validWeddingId(id));
  assert.equal(validWeddingId("bad"), false);
  assert.deepEqual(activityPage({ kind: "payouts", page: "2", limit: "999" }), { kind: "payouts", page: 2, size: 50 });
  assert.deepEqual(activityPage({ kind: "other", page: "-1", limit: "0" }), { kind: "contributions", page: 0, size: 1 });
  const options = activityPage({ kind: "payouts", page: 2, limit: 20 });
  const path = activityPath(id, options);
  assert.match(path, /payout_records\?wedding_id=eq\./);
  assert.match(path, /limit=21&offset=40$/);
  assert.deepEqual(activityResult([1, 2], { kind: "contributions", page: 0, size: 1 }),
    { kind: "contributions", page: 0, size: 1, hasMore: true, entries: [1] });
});
test("financial activity rejects unauthenticated requests", async () => {
  const res = { headers: {}, status(n) { this.code = n; return this; }, setHeader(k,v) { this.headers[k] = v; },
    end(body) { this.body = JSON.parse(body); } };
  await finance({ method: "GET", query: { action: "activity", weddingId: id }, headers: {} }, res);
  assert.equal(res.code, 401);
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("private activity checks ownership with the user's token before reading rows", async () => {
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL, oldKey = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = "https://db.example"; process.env.SUPABASE_ANON_KEY = "anon";
  const calls = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, auth: options.headers.Authorization });
      if (url.endsWith("/auth/v1/user")) return new Response(JSON.stringify({ id: "owner" }));
      if (url.includes("/weddings?")) return new Response(JSON.stringify([]));
      throw new Error("Financial rows must not be fetched for a non-owner");
    };
    const res = { status(n) { this.code = n; return this; }, setHeader() {}, end(body) { this.body = JSON.parse(body); } };
    await finance({ method: "GET", query: { action: "activity", weddingId: id }, headers: { authorization: "Bearer user-token" } }, res);
    assert.equal(res.code, 403);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.auth === "Bearer user-token"));
    assert.match(calls[1].url, /client_owner_id=eq.owner/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = oldKey;
  }
});
