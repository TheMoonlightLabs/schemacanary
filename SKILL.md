---
name: schemacanary
description: Detect silent 200-OK JSON & webhook schema drift (missing, nullified, type-changed, or renamed fields) via zero-dep Node CLI or live web app.
---

# SchemaCanary Skill

Use SchemaCanary to catch silent `200 OK` JSON/webhook schema drift before it breaks downstream CRMs, CDC pipelines, or agent integrations.

## Quick CLI Usage (Zero Dependencies, Node 22+)
```bash
git clone --depth 1 https://github.com/TheMoonlightLabs/schemacanary.git /tmp/schemacanary
node /tmp/schemacanary/bin/schemacanary.mjs --baseline expected.json --current actual.json --json
# Or probe a live https:// JSON endpoint:
node /tmp/schemacanary/bin/schemacanary.mjs --baseline expected.json --url https://api.example.com/health --json
```
- **Exit code `0`:** Clean or additive-only (`info`) changes.
- **Exit code `1`:** Breaking drift (`critical` or `high`: `missing_field`, `type_changed`, `nullified_field`, `renamed_field_candidate`).
- **Exit code `2`:** Invalid arguments or upstream fetch error.

## Programmatic ES Module Import
```js
import { inferSchema, diffPayloads } from "/tmp/schemacanary/src/engine.mjs";
const report = diffPayloads(baselineObj, currentObj);
// report: { ok, breaking, drift_score, severity, counts, changes }
```

## Security & Bounds
- Red-team hardened (v0.3.1): `MAX_DEPTH=16`, `MAX_PATHS=500`, `MAX_KEY_SIMILARITY_LEN=64` with O(min(N,M)) rolling DP, `Object.create(null)` maps, and 6/6 passing `node --test` checks.
- Live Web Playground: https://themoonlightlabs.github.io/schemacanary/
