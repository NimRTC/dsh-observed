#!/usr/bin/env node
// Freeze the run's host pin into data/<date>/host.json.
//
// Reads the append-only lock written by the scan processes (lib/host-lock.mjs)
// and writes the run-level record the dataset carries:
//
//   { schema: 'dsh-observed/host@1', profile, pinned: true|false,
//     digest, packages: {name: version}, ranges: {name: range}, lock }
//
// `digest` is sha256 over the sorted `name@version` lines, so two datasets that
// used the same host builds carry the same digest and a reader can tell a
// plugin change from a host change without re-running anything.
import fs from 'node:fs';
import path from 'node:path';
import { digestOf, readHostLock } from '../lib/host-lock.mjs';

const [lockPath, outPath, profileArg] = process.argv.slice(2);
if (!lockPath || !outPath) {
  console.error('usage: host-lock-to-json.mjs <lock.jsonl> <host.json> [profile]');
  process.exit(3);
}

const lock = readHostLock(lockPath);
const packages = lock.packages;
const host = {
  schema: 'dsh-observed/host@1',
  profile: profileArg || 'dsh@0.2.x',
  pinned: Object.keys(packages).length > 0,
  digest: Object.keys(packages).length ? digestOf(packages) : null,
  packages,
  ranges: lock.ranges,
  lock: path.basename(lockPath),
  written_at: new Date().toISOString(),
  note: 'Host packages resolved once at the start of this run and reused for every row, including the double-run repro. Ranges show what the plugins asked for; packages show what the run actually installed.',
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(host, null, 2)}\n`);
console.log(`host.json: ${Object.keys(packages).length} pinned package(s), digest ${host.digest ? host.digest.slice(0, 12) : 'none'}`);
