#!/usr/bin/env node
// Build a pinned, auditable package selection from a catalog snapshot.
//
//   node scripts/select-top.mjs <catalog.json> [--total 200] [--redline 60]
//        [--exclude spec1,spec2] [--out scripts/specs-top200-<date>.txt] [--meta ...json]
//
// Writes two files:
//   specs-*.txt   one `pkg@version` per line, `#` comment headers, consumable by scripts/batch.mjs
//   select-*.json selection@1 — catalog snapshot, rule, quotas, exclusion counts, per-stratum rows
//
// Nothing here executes a plugin or touches the network. Selection is metadata only.
import fs from 'node:fs';
import path from 'node:path';
import { buildSelection, renderSpecFile } from '../lib/select.mjs';

const args = process.argv.slice(2);
const opt = { total: 200, redline: 60, exclude: [], out: null, meta: null, catalogPath: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--total') opt.total = Number(args[++i]) || opt.total;
  else if (a === '--redline') opt.redline = Number(args[++i]);
  else if (a === '--exclude') opt.exclude = String(args[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--meta') opt.meta = args[++i];
  else if (a === '-h' || a === '--help') {
    console.log('usage: node scripts/select-top.mjs <catalog.json> [--total 200] [--redline 60] [--exclude a,b] [--out file] [--meta file]');
    process.exit(0);
  } else if (a.startsWith('-')) { console.error(`unknown option: ${a}`); process.exit(3); }
  else opt.catalogPath = a;
}
if (!opt.catalogPath) { console.error('missing <catalog.json>'); process.exit(3); }
if (!Number.isFinite(opt.redline)) opt.redline = 60;

const catalog = JSON.parse(fs.readFileSync(opt.catalogPath, 'utf8'));
const plugins = catalog.plugins || catalog.packages || [];
if (!plugins.length) { console.error('catalog has no plugins[]'); process.exit(3); }

// Snapshot date comes from the catalog, not from wall-clock time: the same catalog must
// always produce the same filenames, otherwise a re-run silently looks like a new selection.
const snapshot = String(catalog.updated || catalog.generated_at || '').slice(0, 10)
  || new Date().toISOString().slice(0, 10);
const tag = `top${opt.total}-${snapshot}`;
const outFile = opt.out || path.join('scripts', `specs-${tag}.txt`);
const metaFile = opt.meta || path.join('scripts', `select-${tag}.json`);

const selection = buildSelection(plugins, {
  total: opt.total,
  redlineQuota: opt.redline,
  exclude: opt.exclude,
  catalog: { name: catalog.name ?? null, updated: catalog.updated ?? null, count: catalog.count ?? null },
});

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, renderSpecFile(selection));
fs.writeFileSync(metaFile, `${JSON.stringify(selection, null, 2)}\n`);

const c = selection.counts;
console.log(`catalog ${selection.catalog.name || '?'} updated=${selection.catalog.updated || '?'} plugins=${c.catalog_plugins}`);
console.log(`candidates ${c.candidates} (declares credentials ${c.declared_credentials}, network ${c.declared_network})`);
console.log(`selected ${c.selected} = popular ${c.popular} + redline ${c.redline}${c.short_of_quota ? ' [SHORT OF QUOTA]' : ''}`);
console.log(`excluded ${JSON.stringify(c.excluded)}`);
if (c.duplicate_specs.length) console.error(`WARNING duplicate specs: ${c.duplicate_specs.join(', ')}`);
console.log(`wrote ${outFile}`);
console.log(`wrote ${metaFile}`);
console.log('');
console.log('next: node scripts/batch.mjs --list ' + outFile + ' --out /tmp/batch-' + tag + ' --concurrency 3');
