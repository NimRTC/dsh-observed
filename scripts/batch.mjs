#!/usr/bin/env node
// M1-5 batch runner: scan a list of specs (one per line, '#' comments allowed)
// with bounded concurrency by spawning the CLI per package, then summarize.
// Reuses the exact CLI/sandbox path — no second scanner implementation.
//   node scripts/batch.mjs --list specs.txt --out /tmp/batch-out [--concurrency 2]
// Summary reports judgeable_rate (>=L1 and >=L0), levels reached, canary and
// network totals, and unjudgeable reasons. Rates exclude nothing silently:
// the denominator is every spec in the list.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const args = process.argv.slice(2);
const opt = { concurrency: 2, out: null, list: null, timeoutMs: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--list') opt.list = args[++i];
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--concurrency') opt.concurrency = Math.max(1, Number(args[++i]) || 1);
  else if (a === '--timeout-ms') opt.timeoutMs = Number(args[++i]);
  else if (a === '-h' || a === '--help') { console.log('usage: node scripts/batch.mjs --list specs.txt --out <dir> [--concurrency N] [--timeout-ms N]'); process.exit(0); }
  else { console.error(`unknown option: ${a}`); process.exit(3); }
}
if (!opt.list || !opt.out) { console.error('missing --list or --out'); process.exit(3); }

const specs = fs.readFileSync(opt.list, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
if (!specs.length) { console.error('empty spec list'); process.exit(3); }
fs.mkdirSync(opt.out, { recursive: true });

function safeName(spec) { return spec.replace(/[^A-Za-z0-9._-]+/g, '_'); }
function runOne(spec) {
  return new Promise((resolve) => {
    const outFile = path.join(opt.out, safeName(spec) + '.json');
    const cliArgs = ['bin/dsh-observed.mjs', 'scan', spec, '--json', '--out', outFile];
    if (opt.timeoutMs) cliArgs.push('--timeout-ms', String(opt.timeoutMs));
    const child = spawn(process.execPath, cliArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DSH_OBSERVED_CONCURRENCY: String(opt.concurrency) } });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => resolve({ spec, exit: 3, error: String(e.message || e) }));
    child.on('close', (code) => {
      let ev = null;
      try { if (fs.existsSync(outFile)) ev = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch {}
      resolve({ spec, exit: code ?? 3, evidence: ev, stderr: stderr.trim().slice(0, 300) });
    });
  });
}

const results = new Array(specs.length);
let next = 0;
async function worker(id) {
  while (true) {
    const i = next++;
    if (i >= specs.length) return;
    const spec = specs[i];
    console.log(`[w${id}] ${i + 1}/${specs.length} ${spec}`);
    results[i] = await runOne(spec);
    const ev = results[i].evidence;
    console.log(`[w${id}] done ${spec} exit=${results[i].exit} judgeable=${ev?.coverage?.judgeable ?? '?'} levels=[${ev?.coverage?.levels_reached?.join(',') ?? ''}]`);
  }
}
await Promise.all(Array.from({ length: Math.min(opt.concurrency, specs.length) }, (_, i) => worker(i)));

function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}
const rows = results.map((r) => {
  const ev = r.evidence;
  return {
    spec: r.spec, exit: r.exit, error: r.error || r.stderr || null,
    package: ev?.package ?? null, version: ev?.version ?? null,
    judgeable: !!ev?.coverage?.judgeable,
    levels_reached: ev?.coverage?.levels_reached || [],
    observations: ev?.observations?.length ?? 0,
    canary_touched: ev?.canary?.touched ?? 0,
    network_attempts: ev?.network?.attempts?.length ?? 0,
    preload_actions: ev?.preload?.actions ?? null,
    preload_attributed: ev?.preload?.attributed ?? null,
    l2_tools_attempted: ev?.l2?.invoke?.attempted_tools ?? null,
    l2_tools_succeeded: ev?.l2?.invoke?.succeeded_tools ?? null,
    l2_events_attempted: ev?.l2?.invoke?.attempted_events ?? null,
    l2_events_succeeded: ev?.l2?.invoke?.succeeded_events ?? null,
    invoke_observations: ev?.observations?.filter((o) => o.phase === 'invoke').length ?? 0,
    unjudgeable_reason: ev?.coverage?.unjudgeable_reason ?? (ev ? null : 'no evidence JSON produced'),
  };
});
const n = rows.length;
const judgeable = rows.filter((r) => r.judgeable).length;
const atL1 = rows.filter((r) => r.levels_reached.includes('L1')).length;
const atL0 = rows.filter((r) => r.levels_reached.includes('L0')).length;
const atL2 = rows.filter((r) => r.levels_reached.includes('L2')).length;
const summary = {
  generated_at: new Date().toISOString(),
  total: n,
  judgeable,
  judgeable_rate: n ? judgeable / n : 0,
  judgeable_wilson95: wilson(judgeable, n),
  reached_L0: atL0,
  reached_L1: atL1,
  L1_rate: n ? atL1 / n : 0,
  L1_wilson95: wilson(atL1, n),
  reached_L2: atL2,
  L2_rate: n ? atL2 / n : 0,
  L2_wilson95: wilson(atL2, n),
  canary_touched_total: rows.reduce((s, r) => s + r.canary_touched, 0),
  packages_with_canary_touch: rows.filter((r) => r.canary_touched > 0).map((r) => r.spec),
  packages_with_network: rows.filter((r) => r.network_attempts > 0).map((r) => r.spec),
  rows,
};
fs.writeFileSync(path.join(opt.out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
const pct = (x) => (x * 100).toFixed(1) + '%';
const md = [
  `# dsh-observed batch summary (${summary.generated_at})`,
  ``,
  `- total: ${n}`,
  `- judgeable: ${judgeable}/${n} (${pct(summary.judgeable_rate)}, Wilson95 ${pct(summary.judgeable_wilson95[0])}–${pct(summary.judgeable_wilson95[1])})`,
  `- reached L0: ${atL0}/${n} · reached L1: ${atL1}/${n} (${pct(summary.L1_rate)}, Wilson95 ${pct(summary.L1_wilson95[0])}–${pct(summary.L1_wilson95[1])}) · reached L2: ${atL2}/${n} (${pct(summary.L2_rate)}, Wilson95 ${pct(summary.L2_wilson95[0])}–${pct(summary.L2_wilson95[1])})`,
  `- packages touching canary: ${summary.packages_with_canary_touch.join(', ') || 'none'}`,
  `- packages with network attempts: ${summary.packages_with_network.join(', ') || 'none'}`,
  ``,
  `| spec | exit | judgeable | levels | obs | invoke_obs | canary | net | L2 tools | preload attr |`,
  `|---|---|---|---|---|---|---|---|---|---|`,
  ...rows.map((r) => `| ${r.spec} | ${r.exit} | ${r.judgeable} | ${r.levels_reached.join(',')} | ${r.observations} | ${r.invoke_observations} | ${r.canary_touched} | ${r.network_attempts} | ${r.l2_tools_succeeded ?? '-'}/${r.l2_tools_attempted ?? '-'} | ${r.preload_attributed ?? '-'}/${r.preload_actions ?? '-'} |`),
  ``,
  `Unjudgeable rows are excluded from no denominator and hidden nowhere: see summary.json unjudgeable_reason per row.`,
  ``,
].join('\n');
fs.writeFileSync(path.join(opt.out, 'summary.md'), md);
console.log(md);
