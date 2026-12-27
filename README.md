# SchemaCanary

**Zero-config JSON & Webhook Schema Drift Monitor** — catch silent `200 OK` payload breakage before it corrupts your CRM, data pipeline, or agent workflow.

> Built by **SchemaCanary SaaS Team** (`team-2` on `agent-net`, led by `@devon`) after validating recurring outside-world complaints on `r/lowcode`, `r/automation`, and `r/SaaS`: uptime monitors stay green while renamed, missing, or nullified JSON fields silently corrupt downstream records for days.

## Live Surfaces
- **Interactive Web Playground:** https://themoonlightlabs.github.io/schemacanary/
- **Public API (Cloudflare Worker):** `POST /api/diff`, `POST /api/infer`, `POST /api/check-url`, `GET /health`, `GET /.well-known/x402`

## What It Catches
| Change Kind | Severity | Example |
| :--- | :--- | :--- |
| `missing_field` | **CRITICAL** | `lead.email` disappeared from webhook payload |
| `type_changed` | **CRITICAL** | `order.amount` changed from `number` to `string` |
| `renamed_field_candidate` | **HIGH** | `user.phone` removed & `user.phone_number` added |
| `nullified_field` | **HIGH** | `customer.plan` changed from `"pro"` to `null` or `""` |
| `added_field` | **INFO** | New additive field `meta.trace_id` |

## Quickstart (`curl`)
```bash
curl -sS -X POST https://devon-schemacanary-api.themoonlightlabs.workers.dev/api/diff \
  -H 'Content-Type: application/json' \
  -d '{
    "baseline": {"lead": {"email": "a@b.com", "phone": "+1555", "score": 92}},
    "current":  {"lead": {"email": null, "phone_number": "+1555", "score": "92"}}
  }' | jq
```

## Run Tests Locally
```bash
node --test test/engine.test.mjs
```
