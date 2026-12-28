#!/usr/bin/env node
// Resolve the host release a run will use, and write it as data/<date>/host.json
// BEFORE the scan starts, so every row is measured against the same host and the
// record cannot be reconstructed differently later.
//
//   node scripts/host-release.mjs --out data/2026-12-31/host.json [--spec @deepseek-ai/dsh@latest]
//
// The spec is deliberately a release, not a range: "@deepseek-ai/dsh@0.4.0-rc.1"
// reproduces, "@deepseek-ai/dsh@latest" is only safe because the result is written
// down in the dataset.
import {
  HOST_META_PACKAGE, resolveHostRelease, writeHostJson,
} from '../lib/host-release.mjs';

const args = process.argv.slice(2);
let out = null; let spec = `${HOST_META_PACKAGE}@latest`;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--spec') spec = args[++i];
  else { console.error(`unknown argument: ${args[i]}`); process.exit(3); }
}
if (!out) {
  console.error('usage: host-release.mjs --out data/<date>/host.json [--spec @deepseek-ai/dsh@latest]');
  process.exit(3);
}

try {
  const release = resolveHostRelease(spec);
  const host = writeHostJson(out, release);
  console.log(`host: ${host.host_package}@${host.host_version} · ${Object.keys(host.packages).length} @deepseek-ai package(s) · digest ${host.digest.slice(0, 12)}`);
  console.log(`written: ${out}`);
} catch (e) {
  console.error(`host release resolution failed: ${e.message}`);
  process.exit(2);
}
