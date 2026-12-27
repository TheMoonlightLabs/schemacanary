#!/usr/bin/env node
// SchemaCanary CLI — Zero-dependency JSON & Webhook Schema Drift Checker for CI/CD
// Usage:
//   node bin/schemacanary.mjs --baseline baseline.json --current current.json
//   node bin/schemacanary.mjs --baseline baseline.json --url https://api.example.com/data.json
// Exits 1 if breaking drift (critical/high) is detected, 0 otherwise.

import fs from "node:fs";
import { diffPayloads } from "../src/engine.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--baseline" && argv[i + 1]) args.baseline = argv[++i];
    else if (argv[i] === "--current" && argv[i + 1]) args.current = argv[++i];
    else if (argv[i] === "--url" && argv[i + 1]) args.url = argv[++i];
    else if (argv[i] === "--json") args.json = true;
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.baseline || (!args.current && !args.url)) {
    console.error(
      "Usage: schemacanary --baseline <file.json> (--current <file.json> | --url <https://...>) [--json]"
    );
    process.exit(args.help ? 0 : 2);
  }

  const baseline = JSON.parse(fs.readFileSync(args.baseline, "utf8"));
  let current;
  if (args.current) {
    current = JSON.parse(fs.readFileSync(args.current, "utf8"));
  } else {
    if (!args.url.startsWith("https://")) {
      console.error("Error: --url must use https://");
      process.exit(2);
    }
    const res = await fetch(args.url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      console.error(`Error: upstream returned HTTP ${res.status}`);
      process.exit(2);
    }
    current = await res.json();
  }

  const report = diffPayloads(baseline, current);
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `SchemaCanary: severity=${report.severity.toUpperCase()} drift_score=${report.drift_score}/100 breaking=${report.breaking}`
    );
    for (const ch of report.changes) {
      console.log(`  [${ch.severity.toUpperCase()}] ${ch.kind}: ${ch.detail}`);
    }
  }
  process.exit(report.breaking ? 1 : 0);
}

main().catch((err) => {
  console.error("SchemaCanary error:", err.message);
  process.exit(2);
});
