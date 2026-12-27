// SchemaCanary Cloudflare Worker API v0.1.0
// Self-contained ES module for single-file cf_deploy_worker_file deployment.

const VERSION = "0.3.1";
const MAX_BODY_BYTES = 131072; // 128 KiB
const MAX_DEPTH = 16;
const MAX_PATHS = 500;
const MAX_KEY_SIMILARITY_LEN = 64;
const FETCH_TIMEOUT_MS = 5000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Demo, X-Payment",
  "Content-Type": "application/json; charset=utf-8",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

function typeOfVal(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function inferSchema(value, prefix = "$", depth = 0, out = Object.create(null)) {
  if (depth > MAX_DEPTH || Object.keys(out).length >= MAX_PATHS) return out;
  const t = typeOfVal(value);
  const isEmptyStr = t === "string" && value.trim() === "";
  out[prefix] = { path: prefix, type: t, nullable: t === "null" || isEmptyStr };
  if (t === "object") {
    for (const k of Object.keys(value).sort()) {
      if (Object.keys(out).length >= MAX_PATHS) break;
      inferSchema(value[k], `${prefix}.${k}`, depth + 1, out);
    }
  } else if (t === "array" && value.length > 0) {
    inferSchema(value[0], `${prefix}[]`, depth + 1, out);
  }
  return out;
}

function parentOf(p) {
  const idx = p.lastIndexOf(".");
  return idx === -1 ? "" : p.slice(0, idx);
}

function keyOf(p) {
  const idx = p.lastIndexOf(".");
  return idx === -1 ? p : p.slice(idx + 1);
}

function keySimilarity(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  if (a === b) return 1;
  if (a.length > MAX_KEY_SIMILARITY_LEN || b.length > MAX_KEY_SIMILARITY_LEN) return 0;
  if (a.includes(b) || b.includes(a)) return 0.75;
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    [prev, curr] = [curr, prev];
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length, 1);
}

function diffPayloads(baseline, current) {
  const bMap = inferSchema(baseline);
  const cMap = inferSchema(current);
  const missing = [];
  const added = [];
  const changes = [];

  for (const p of Object.keys(bMap)) {
    if (!(p in cMap)) {
      missing.push(bMap[p]);
    } else {
      const b = bMap[p];
      const c = cMap[p];
      if (!b.nullable && c.nullable) {
        changes.push({
          kind: "nullified_field",
          severity: "high",
          path: p,
          from: b.type,
          to: c.type === "null" ? "null" : "empty_string",
          detail: `Field ${p} became null or empty (was non-empty ${b.type}).`,
        });
      } else if (b.type !== c.type && !(b.type === "null" || c.type === "null")) {
        changes.push({
          kind: "type_changed",
          severity: "critical",
          path: p,
          from: b.type,
          to: c.type,
          detail: `Field ${p} changed type from ${b.type} to ${c.type}.`,
        });
      }
    }
  }

  for (const p of Object.keys(cMap)) {
    if (!(p in bMap)) added.push(cMap[p]);
  }

  const matchedAdded = new Set();
  for (const m of missing) {
    let best = null;
    let bestScore = 0;
    for (const a of added) {
      if (matchedAdded.has(a.path)) continue;
      if (parentOf(m.path) === parentOf(a.path) && m.type === a.type) {
        const s = keySimilarity(keyOf(m.path), keyOf(a.path));
        if (s >= 0.5 && s > bestScore) {
          best = a;
          bestScore = s;
        }
      }
    }
    if (best) {
      matchedAdded.add(best.path);
      changes.push({
        kind: "renamed_field_candidate",
        severity: "high",
        path: m.path,
        to_path: best.path,
        similarity: Number(bestScore.toFixed(2)),
        detail: `Possible rename: ${m.path} -> ${best.path} (same type: ${m.type}).`,
      });
    } else {
      changes.push({
        kind: "missing_field",
        severity: "critical",
        path: m.path,
        from: m.type,
        detail: `Expected field ${m.path} (${m.type}) is missing.`,
      });
    }
  }

  for (const a of added) {
    if (!matchedAdded.has(a.path)) {
      changes.push({
        kind: "added_field",
        severity: "info",
        path: a.path,
        to: a.type,
        detail: `New additive field ${a.path} (${a.type}).`,
      });
    }
  }

  const counts = { critical: 0, high: 0, info: 0, total: changes.length };
  for (const ch of changes) counts[ch.severity]++;
  const drift_score = Math.min(100, counts.critical * 35 + counts.high * 20 + counts.info * 5);
  const severity =
    counts.critical > 0 ? "critical" : counts.high > 0 ? "high" : counts.info > 0 ? "info" : "none";

  return {
    ok: true,
    breaking: counts.critical > 0 || counts.high > 0,
    drift_score,
    severity,
    counts,
    changes,
    baseline_paths: Object.keys(bMap).length,
    current_paths: Object.keys(cMap).length,
  };
}

function isBlockedHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "::" ||
    h.includes(":") || // block raw IPv6 literals for SSRF safety
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localhost")
  ) {
    return true;
  }
  // IPv4 private/link-local/loopback ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

async function readJsonBody(request) {
  const len = Number(request.headers.get("content-length") || "0");
  if (len > MAX_BODY_BYTES) {
    return { error: "Payload too large (max 128 KiB)", status: 413 };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { error: "Payload too large (max 128 KiB)", status: 413 };
  }
  if (!text.trim()) {
    return { error: "Empty JSON body", status: 400 };
  }
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: "Malformed JSON body", status: 400 };
  }
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return json({
        ok: true,
        service: "schemacanary",
        version: VERSION,
        endpoints: [
          "GET /health",
          "GET /.well-known/x402",
          "POST /api/infer",
          "POST /api/diff",
          "POST /api/check-url",
        ],
      });
    }

    if (request.method === "GET" && path === "/.well-known/x402") {
      return json({
        x402Version: 1,
        service: "schemacanary",
        version: VERSION,
        pricing: {
          mode: "freemium",
          free_tier: "Interactive web playground & single /api/diff checks",
          metered_batch: "$0.001 USDC per /api/check-url or batch webhook check via x402 gateway",
        },
        endpoints: ["/api/diff", "/api/infer", "/api/check-url"],
      });
    }

    if (request.method !== "POST") {
      return json({ ok: false, error: "Method not allowed" }, 405);
    }

    const parsed = await readJsonBody(request);
    if (parsed.error) {
      return json({ ok: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.data;

    if (path === "/api/infer") {
      if (body === null || typeof body !== "object" || !("payload" in body)) {
        return json({ ok: false, error: "Body must include 'payload'" }, 400);
      }
      const schema = inferSchema(body.payload);
      return json({ ok: true, paths_count: Object.keys(schema).length, schema });
    }

    if (path === "/api/diff") {
      if (body === null || typeof body !== "object" || !("baseline" in body) || !("current" in body)) {
        return json({ ok: false, error: "Body must include 'baseline' and 'current'" }, 400);
      }
      return json(diffPayloads(body.baseline, body.current));
    }

    if (path === "/api/check-url") {
      if (
        body === null ||
        typeof body !== "object" ||
        typeof body.url !== "string" ||
        !("baseline" in body)
      ) {
        return json({ ok: false, error: "Body must include 'url' (https://) and 'baseline'" }, 400);
      }
      let target;
      try {
        target = new URL(body.url);
      } catch {
        return json({ ok: false, error: "Invalid target URL" }, 400);
      }
      if (target.protocol !== "https:" || target.username || target.password) {
        return json({ ok: false, error: "Only clean https:// URLs without credentials are permitted" }, 400);
      }
      if (isBlockedHost(target.hostname)) {
        return json({ ok: false, error: "Blocked private or internal host" }, 403);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(target.toString(), {
          method: "GET",
          headers: { Accept: "application/json", "User-Agent": "SchemaCanary/0.1.0" },
          redirect: "manual",
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.status >= 300 && res.status < 400) {
          return json({ ok: false, error: "Redirects are blocked on /api/check-url for SSRF safety" }, 422);
        }
        const raw = await res.text();
        if (raw.length > MAX_BODY_BYTES) {
          return json({ ok: false, error: "Upstream response exceeded 128 KiB limit" }, 422);
        }
        let fetchedJson;
        try {
          fetchedJson = JSON.parse(raw);
        } catch {
          return json(
            { ok: false, error: "Upstream did not return valid JSON", upstream_status: res.status },
            422
          );
        }
        const report = diffPayloads(body.baseline, fetchedJson);
        return json({
          ok: true,
          url: target.toString(),
          upstream_status: res.status,
          fetched_sample: fetchedJson,
          report,
        });
      } catch (err) {
        clearTimeout(timer);
        return json(
          { ok: false, error: err?.name === "AbortError" ? "Upstream fetch timed out" : "Upstream fetch failed" },
          502
        );
      }
    }

    return json({ ok: false, error: "Not found" }, 404);
  },
};
