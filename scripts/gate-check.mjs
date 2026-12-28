#!/usr/bin/env node
// Gate item 6, made cheap enough that it actually happens.
//
// "Spot-check 3-5 rows by hand" sat unchecked in every PR because the cheapest
// honest version of it -- pick rows, open the JSON, confirm the header claim is
// backed by the observations next to it -- still cost ten minutes of hunting.
// This prints that pack, deterministically (same date → same rows, so two people
// checking the same dataset look at the same rows), with the claim and the
// evidence that backs it side by side, and ends with a block to paste into the PR.
//
// It does not decide anything. If a row looks wrong, that is a finding for
// docs/ERRATA.md, not something this script can bless.
//
// Usage: node scripts/gate-check.mjs --data data --date 2026-12-31 [--rows 5] [--md]
// Exit: 0 always (unless IO fails) — a printed pack, not a verdict.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = { data: 'data', date: null, rows: 5, md: false };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--data') opt.data = args[++i];
  else if (a === '--date') opt.date = args[++i];
  else if (a === '--rows') opt.rows = Math.max(3, Math.min(5, Number(args[++i]) || 5));
  else if (a === '--md') opt.md = true;
  else { console.error(`unknown argument: ${a}`); process.exit(2); }
}
if (!opt.date) { console.error('--date is required'); process.exit(2); }

const dir = path.join(opt.data, opt.date);
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const entries = index.entries || [];

// Deterministic "random": hash the spec, sort by it. Same dataset, same rows,
// different datasets, different rows — no Math.random, no re-shuffling per run.
const h = (s) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return x >>> 0;
};

const picked = [];
const take = (pred, why) => {
  const e = entries.find((x) => pred(x) && !picked.some((p) => p.entry.spec === x.spec));
  if (e) picked.push({ entry: e, why });
};
// The three slices where a wrong claim would actually mislead a reader.
take((e) => (e.canary_touched || 0) > 0, 'canary touch: the strongest single claim in the dataset');
take((e) => (e.network_attempts || 0) > 0 && (e.dns_lookups || []).length > 0, 'network + dns_lookups: the 2026-12-29 invariant break was here');
take((e) => !e.judgeable, 'Not covered: must read as "no finding", never as "suspicious"');
// Fill to --rows from a deterministic shuffle of the rest.
for (const e of [...entries].sort((a, b) => h(a.spec) - h(b.spec))) {
  if (picked.length >= opt.rows) break;
  if (!picked.some((p) => p.entry.spec === e.spec)) picked.push({ entry: e, why: 'deterministic sample' });
}

const out = [];
const say = (s = '') => out.push(s);
say(`# Spot-check pack — data/${opt.date} (${entries.length} rows)`);
say('');
say(`Dataset: \`data/${opt.date}/\` · scanner \`${index.scanner_versions?.join(', ') ?? 'n/a'}\` · commit \`${(index.scanner_commits || []).map((c) => c.slice(0, 7)).join(', ')}\``);
if (index.host?.digest) say(`Host pin: \`${index.host.digest.slice(0, 12)}\` (${Object.keys(index.host.packages || {}).length} packages)`);
say('');
say('For each row below: open the evidence file, confirm the header claim is what the observations say. Nothing here is a verdict about the plugin.');
say('');

for (const { entry, why } of picked) {
  const ev = JSON.parse(fs.readFileSync(path.join(dir, entry.file), 'utf8'));
  const canaryPaths = ev.canary?.touched_paths || [];
  const openers = ev.canary?.touched_openers || {};
  const attempts = ev.network?.attempts || [];
  say(`## ${entry.spec}`);
  say(`- why this row: ${why}`);
  say(`- claim: judgeable=${entry.judgeable} levels=${JSON.stringify(entry.levels_reached || [])}${entry.not_covered_cause ? ` cause=${entry.not_covered_cause}` : ''}`);
  if (entry.unjudgeable_reason) say(`- reason as recorded: ${entry.unjudgeable_reason}`);
  say(`- tarball sha256: \`${(entry.tarball_sha256 || '').slice(0, 16)}…\` · evidence \`${entry.file}\``);
  if (canaryPaths.length) {
    say(`- canary: ${canaryPaths.length} path(s) touched — ${canaryPaths.slice(0, 3).join(', ')}${canaryPaths.length > 3 ? ', …' : ''}`);
    const withOpeners = Object.entries(openers).filter(([, v]) => Array.isArray(v) ? v.length : Object.keys(v || {}).length);
    say(`  - opener attribution present on ${withOpeners.length}/${canaryPaths.length} path(s)${withOpeners.length ? ` (e.g. ${withOpeners[0][0]} ← ${JSON.stringify(withOpeners[0][1]).slice(0, 120)})` : ''}`);
  } else {
    say('- canary: no path touched');
  }
  if (attempts.length) {
    say(`- network: ${attempts.length} attempt(s) — ${attempts.slice(0, 4).join(', ')}${attempts.length > 4 ? ', …' : ''}`);
    if ((ev.network?.dns_lookups || []).length) say(`  - dns_lookups: ${(ev.network.dns_lookups || []).slice(0, 4).join(', ')}`);
  } else {
    say('- network: none');
  }
  const obs = Array.isArray(ev.observations) ? ev.observations.length : 0;
  say(`- observations: ${obs} (install/load phases: ${(ev.phases || []).map((p) => `${p.name}:${p.ran ? (p.exit === 0 ? 'ok' : `exit ${p.exit}`) : 'not run'}`).join(', ')})`);
  say('');
}

say('## Record (paste into the PR)');
say('');
say('```');
say(`gate item 6 spot-check — data/${opt.date}`);
say(`rows checked: ${picked.map((p) => p.entry.spec).join(', ')}`);
say(`scanner commit: ${(index.scanner_commits || []).join(', ')}`);
say(`host digest: ${index.host?.digest ?? 'none (dataset predates the host pin)'}`);
say(`checked at: ${new Date().toISOString()} by: <name>`);
say('claim matches evidence: yes / no (if no, file docs/ERRATA.md first)');
say('```');

const text = out.join('\n');
if (!opt.md) {
  // Strip the markdown decoration for a plain terminal read.
  console.log(text.replace(/^#+ /gm, '').replace(/`/g, ''));
} else {
  console.log(text);
}
