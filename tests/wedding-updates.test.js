import test from "node:test";
import assert from "node:assert/strict";
import team from "../api/team.js";
import guest from "../api/guest.js";

const weddingId = "52000000-0000-4000-8000-000000000001";
const updateId = "55000000-0000-4000-8000-000000000001";
const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json" }
});
const makeResponse = () => ({
  statusCode: 200, headers: {},
  status(code) { this.statusCode = code; return this; },
  setHeader(name, value) { this.headers[name] = value; },
  json(body) { this.body = body; },
  end(body) { this.body = JSON.parse(body); }
});
function withSupabase(t, handler) {
  const originalFetch = globalThis.fetch;
  const previous = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY };
  process.env.SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_ANON_KEY = "test-anon";
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test("wedding update editor list requires auth and uses the scoped database function", async t => {
  const calls = [];
  withSupabase(t, async (input, init = {}) => {
    const url = new URL(input); calls.push({ path: url.pathname, method: init.method, body: init.body && JSON.parse(init.body) });
    if (url.pathname === "/auth/v1/user") return response({ id: "51000000-0000-4000-8000-000000000019", email: "manager@example.test" });
    if (url.pathname === "/rest/v1/rpc/get_wedding_updates_for_editor") return response([{ id: updateId, title: "A date update", status: "draft" }]);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  const res = makeResponse();
  await team({ method: "GET", query: { action: "updates-list", weddingId }, headers: { authorization: "Bearer manager-token" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.updates[0].status, "draft");
  assert.equal(calls[1].body.p_wedding_id, weddingId);
  assert.equal(calls[1].method, "POST");
});

test("wedding update saves are validated and sent through the authorization RPC", async t => {
  const calls = [];
  withSupabase(t, async (input, init = {}) => {
    const url = new URL(input); calls.push({ path: url.pathname, body: init.body && JSON.parse(init.body) });
    if (url.pathname === "/auth/v1/user") return response({ id: "51000000-0000-4000-8000-000000000019", email: "manager@example.test" });
    if (url.pathname === "/rest/v1/rpc/save_wedding_update") return response(updateId);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  const valid = { weddingId, id: updateId, title: "A date update", body: "The family lunch starts at noon.", category: "schedule", actionKey: "details", pinned: true, status: "published" };
  const res = makeResponse();
  await team({ method: "POST", query: { action: "updates-save", weddingId }, headers: { authorization: "Bearer manager-token" }, body: valid }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.id, updateId);
  assert.equal(calls[1].path, "/rest/v1/rpc/save_wedding_update");
  assert.equal(calls[1].body.p_wedding_id, weddingId);
  assert.equal(calls[1].body.p_status, "published");
  assert.equal(calls[1].body.p_action_key, "details");

  const invalid = makeResponse();
  await updates({ method: "POST", query: { action: "save" }, headers: { authorization: "Bearer manager-token" },
    body: { ...valid, actionKey: "https://example.test" } }, invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(calls.length, 2, "invalid actions never reach the database");
});

test("public wedding update endpoint only asks the database for the public feed", async t => {
  const calls = [];
  withSupabase(t, async (input, init = {}) => {
    const url = new URL(input); calls.push({ path: url.pathname, body: init.body && JSON.parse(init.body) });
    if (url.pathname === "/rest/v1/rpc/get_public_wedding_updates") return response([
      { id: updateId, title: "Join us", body: "See you soon", status: "published" }
    ]);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  const res = makeResponse();
  await guest({ method: "GET", query: { action: "updates", slug: "sample-couple" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.updates[0].title, "Join us");
  assert.equal(calls[0].path, "/rest/v1/rpc/get_public_wedding_updates");
  assert.deepEqual(calls[0].body, { p_slug: "sample-couple" });
  const bad = makeResponse();
  await guest({ method: "GET", query: { action: "updates", slug: "../private" } }, bad);
  assert.equal(bad.statusCode, 404);
  assert.equal(calls.length, 1);
});
