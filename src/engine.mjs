// SchemaCanary Core Engine — Zero-dependency ES module (Node 22 + Cloudflare Workers)

export const MAX_DEPTH = 16;
export const MAX_PATHS = 500;

export function typeOfVal(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

export function inferSchema(value, prefix = "$", depth = 0, out = Object.create(null)) {
  if (depth > MAX_DEPTH || Object.keys(out).length >= MAX_PATHS) return out;
  const t = typeOfVal(value);
  const isEmptyStr = t === "string" && value.trim() === "";
  out[prefix] = {
    path: prefix,
    type: t,
    nullable: t === "null" || isEmptyStr,
  };
  if (t === "object") {
    const keys = Object.keys(value).sort();
    for (const k of keys) {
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

export const MAX_KEY_SIMILARITY_LEN = 64;

export function keySimilarity(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  if (a === b) return 1;
  if (a.length > MAX_KEY_SIMILARITY_LEN || b.length > MAX_KEY_SIMILARITY_LEN) return 0;
  if (a.includes(b) || b.includes(a)) return 0.75;
  // O(min(N, M)) space rolling-row Levenshtein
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

export function diffPayloads(baseline, current) {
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
