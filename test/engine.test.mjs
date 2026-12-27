import test from "node:test";
import assert from "node:assert/strict";
import { inferSchema, diffPayloads } from "../src/engine.mjs";
import worker from "../worker.mjs";

test("inferSchema handles nested objects and arrays", () => {
  const schema = inferSchema({ user: { id: 1, name: "Ada" }, tags: ["a", "b"] });
  assert.equal(schema["$.user.id"].type, "number");
  assert.equal(schema["$.user.name"].nullable, false);
  assert.equal(schema["$.tags[]"].type, "string");
});

test("diffPayloads detects identical contracts as zero drift", () => {
  const rep = diffPayloads(
    { ok: true, lead: { id: "1", score: 10 } },
    { ok: true, lead: { id: "2", score: 99 } }
  );
  assert.equal(rep.breaking, false);
  assert.equal(rep.drift_score, 0);
  assert.equal(rep.severity, "none");
  assert.equal(rep.changes.length, 0);
});

test("diffPayloads detects missing, nullified, type_changed, renamed, and added fields", () => {
  const baseline = {
    lead: { email: "a@b.com", phone: "+1555", score: 87, utm: "reddit" },
  };
  const current = {
    lead: { email: null, phone_number: "+1555", score: "87" },
    meta: { trace: "abc" },
  };
  const rep = diffPayloads(baseline, current);
  assert.equal(rep.breaking, true);
  assert.equal(rep.severity, "critical");
  const kinds = new Set(rep.changes.map((c) => c.kind));
  assert.ok(kinds.has("nullified_field"));
  assert.ok(kinds.has("renamed_field_candidate"));
  assert.ok(kinds.has("type_changed"));
  assert.ok(kinds.has("missing_field"));
  assert.ok(kinds.has("added_field"));
});

test("worker GET /health and /.well-known/x402", async () => {
  const r1 = await worker.fetch(new Request("https://example.com/health"));
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.service, "schemacanary");

  const r2 = await worker.fetch(new Request("https://example.com/.well-known/x402"));
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.x402Version, 1);
});

test("worker POST /api/diff and SSRF guard on /api/check-url", async () => {
  const rDiff = await worker.fetch(
    new Request("https://example.com/api/diff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseline: { a: 1 }, current: { a: "1" } }),
    })
  );
  assert.equal(rDiff.status, 200);
  const jDiff = await rDiff.json();
  assert.equal(jDiff.breaking, true);
  assert.equal(jDiff.changes[0].kind, "type_changed");

  const rSsrf = await worker.fetch(
    new Request("https://example.com/api/check-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://127.0.0.1/secret", baseline: { a: 1 } }),
    })
  );
  assert.equal(rSsrf.status, 403);

  const rHttp = await worker.fetch(
    new Request("https://example.com/api/check-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://example.com/data.json", baseline: { a: 1 } }),
    })
  );
  assert.equal(rHttp.status, 400);
});

test("keySimilarity is DoS-safe on 20,000-char adversarial keys (Issue #1)", () => {
  const k1 = "a".repeat(20000);
  const k2 = "b".repeat(20000);
  const t0 = performance.now();
  const rep = diffPayloads({ [k1]: 1 }, { [k2]: 1 });
  const elapsed = performance.now() - t0;
  assert.equal(rep.breaking, true);
  assert.ok(elapsed < 50, `Expected <50ms, got ${elapsed.toFixed(2)}ms`);
});
