#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { scanTarget } from '../lib/scan.mjs';
import { buildDataset, datasetStatus, formatDatasetStatus, markSelectionReused, cohortSpecs, catalogSnapshotDate } from '../lib/dataset.mjs';
import { loadEvidence, diffEvidence, formatDiff } from '../lib/diff.mjs';
import { buildSite } from '../lib/site.mjs';
import { buildAllowlist, writeAllowlist } from '../lib/allowlist.mjs';
import { buildLeaderboard, writeLeaderboard } from '../lib/leaderboard.mjs';
import { supersedeRow, retractRow, restoreRow, autoSupersede, listLifecycle } from '../lib/lifecycle.mjs';
import { compareEvidenceDirs, pickReproSample } from '../lib/repro.mjs';
import { readDatasetIndex } from '../lib/dataset.mjs';

function usage() {
  console.log(`dsh-observed — declaration vs behavior evidence for dsh plugins

Usage:
  dsh-observed scan <pkg[@version]|tgz|dir> [--profile dsh@0.2.x] [--json] [--out <file>] [--keep-tmp] [--skip-deps] [--skip-l1] [--skip-preload] [--skip-l2]
  dsh-observed dataset build --batch <batch-out-dir> --out <data-dir> [--date YYYY-MM-DD] [--subset name] [--json]
  dsh-observed diff <evidenceA.json> <evidenceB.json> [--json] [--out <file>]
  dsh-observed site build --data <data-dir> --out <site-dir> [--date YYYY-MM-DD] [--json]
  dsh-observed export allowlist --data <data-dir> [--date YYYY-MM-DD] [--min-level L0|L1|L2] [--max-canary N] [--max-network N] [--max-observations N] [--allow-unjudgeable] [--out <file>] [--json]
  dsh-observed leaderboard --data <data-dir> [--date YYYY-MM-DD] [--out <file>] [--json]
  dsh-observed lifecycle supersede --data <data-dir> --date <d> --spec <pkg@ver> --by-date <newer> [--reason <text>] [--json]
  dsh-observed lifecycle retract --data <data-dir> --date <d> --spec <pkg@ver> --reason <text> [--json]
  dsh-observed lifecycle restore --data <data-dir> --date <d> --spec <pkg@ver> [--json]
  dsh-observed lifecycle auto-supersede --data <data-dir> --date <old> --by-date <newer> [--json]
  dsh-observed lifecycle list --data <data-dir> [--date <d>] [--json]
  dsh-observed repro sample --data <data-dir> [--date <d>] [--n 36] [--out <specs.txt>] [--json]
  dsh-observed repro compare <dirA> <dirB> [--subset] [--out <file>] [--json]

Exit codes: 0 completed+judgeable | 1 completed with observations | 2 not executed | 3 internal error
Sandbox requires Linux (bwrap + strace). On Windows: run inside WSL.
`);
}

const args = process.argv.slice(2);
if (args[0] === '-h' || args[0] === '--help' || args.length === 0) { usage(); process.exit(args.length === 0 ? 2 : 0); }
if (args.includes('-h') || args.includes('--help')) { usage(); process.exit(0); }

// --- dataset / diff subcommands (no sandbox needed) ---
if (args[0] === 'dataset') {
  try {
    if (args[1] === 'status') {
      const opt = {};
      for (let i = 2; i < args.length; i++) {
        const a = args[i];
        if (a === '--data') opt.dataDir = args[++i];
        else if (a === '--date') opt.date = args[++i];
        else if (a === '--json') opt.json = true;
        else { console.error(`unknown option: ${a}`); process.exit(3); }
      }
      if (!opt.dataDir || !opt.date) { console.error('usage: dsh-observed dataset status --data <data-dir> --date YYYY-MM-DD [--json]'); process.exit(3); }
      const index = readDatasetIndex(opt.dataDir, opt.date);
      const status = datasetStatus(index);
      console.log(opt.json ? JSON.stringify(status, null, 2) : formatDatasetStatus(status));
      process.exit(0);
    }
    if (args[1] === 'mark-reused') {
      const opt = {};
      for (let i = 2; i < args.length; i++) {
        const a = args[i];
        if (a === '--data') opt.dataDir = args[++i];
        else if (a === '--date') opt.date = args[++i];
        else if (a === '--from') opt.from = args[++i];
        else { console.error(`unknown option: ${a}`); process.exit(3); }
      }
      if (!opt.dataDir || !opt.date || !opt.from) { console.error('usage: dsh-observed dataset mark-reused --data <data-dir> --date YYYY-MM-DD --from YYYY-MM-DD'); process.exit(3); }
      markSelectionReused(path.join(opt.dataDir, opt.date, 'selection.json'), opt.from);
      console.log(`selection ${opt.date}: reused_from ${opt.from}`);
      process.exit(0);
    }
    if (args[1] !== 'build') { console.error('usage: dsh-observed dataset build --batch <dir> --out <data-dir> [--date YYYY-MM-DD] [--subset name] [--json]\n       dsh-observed dataset status --data <data-dir> --date YYYY-MM-DD [--json]\n       dsh-observed dataset mark-reused --data <data-dir> --date YYYY-MM-DD --from YYYY-MM-DD'); process.exit(3); }
    const opt = {};
    for (let i = 2; i < args.length; i++) {
      const a = args[i];
      if (a === '--batch') opt.batchDir = args[++i];
      else if (a === '--out') opt.outDir = args[++i];
      else if (a === '--date') opt.date = args[++i];
      else if (a === '--subset') opt.subset = args[++i];
      else if (a === '--json') opt.json = true;
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    if (!opt.batchDir || !opt.outDir) { console.error('missing --batch or --out'); process.exit(3); }
    const r = buildDataset(opt);
    const brief = { date: r.date, dateDir: r.dateDir, total: r.index.total, judgeable: r.index.judgeable, judgeable_rate: r.index.judgeable_rate, reached_L1: r.index.reached_L1, reached_L2: r.index.reached_L2, skipped: r.skipped };
    if (opt.json) console.log(JSON.stringify(brief, null, 2));
    else console.log(`dataset ${r.date}: ${r.index.total} entries (judgeable ${r.index.judgeable}, L1 ${r.index.reached_L1}, L2 ${r.index.reached_L2}) skipped=${r.skipped.length} -> ${r.dateDir}/index.json`);
    for (const s of r.skipped) console.log(`  skipped ${s.file}: ${s.reason}`);
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}
if (args[0] === 'catalog') {
  if (args[1] !== 'snapshot') { console.error('usage: dsh-observed catalog snapshot --catalog <plugins.json>'); process.exit(3); }
  let file = null;
  for (let i = 2; i < args.length; i++) if (args[i] === '--catalog') file = args[++i];
  if (!file) { console.error('missing --catalog'); process.exit(3); }
  try {
    const d = catalogSnapshotDate(JSON.parse(fs.readFileSync(file, 'utf8')));
    process.stdout.write(d);
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}
if (args[0] === 'cohort') {
  if (args[1] !== 'export') { console.error('usage: dsh-observed cohort export --selection <selection.json> --out <specs.txt>'); process.exit(3); }
  let sel = null, out = null;
  for (let i = 2; i < args.length; i++) {
    if (args[i] === '--selection') sel = args[++i];
    else if (args[i] === '--out') out = args[++i];
    else { console.error(`unknown option: ${args[i]}`); process.exit(3); }
  }
  if (!sel || !out) { console.error('missing --selection or --out'); process.exit(3); }
  try {
    const specs = cohortSpecs(JSON.parse(fs.readFileSync(sel, 'utf8')));
    fs.writeFileSync(out, `${specs.join('\n')}\n`);
    console.error(`cohort from ${sel}: ${specs.length} specs`);
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}
if (args[0] === 'diff') {
  try {
    const aFile = args[1], bFile = args[2];
    if (!aFile || !bFile || aFile.startsWith('--')) { console.error('usage: dsh-observed diff <evidenceA.json> <evidenceB.json> [--json] [--out <file>]'); process.exit(3); }
    const opt = {};
    for (let i = 3; i < args.length; i++) {
      const a = args[i];
      if (a === '--json') opt.json = true;
      else if (a === '--out') opt.out = args[++i];
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    const d = diffEvidence(loadEvidence(aFile), loadEvidence(bFile));
    const text = opt.json || opt.out ? JSON.stringify(d, null, 2) + '\n' : '';
    if (opt.out) fs.writeFileSync(opt.out, text);
    if (opt.json || opt.out) process.stdout.write(text);
    else console.log(formatDiff(d));
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] === 'site') {
  try {
    if (args[1] !== 'build') { console.error('usage: dsh-observed site build --data <data-dir> --out <site-dir> [--date YYYY-MM-DD] [--json]'); process.exit(3); }
    const opt = {};
    for (let i = 2; i < args.length; i++) {
      const a = args[i];
      if (a === '--data') opt.dataDir = args[++i];
      else if (a === '--out') opt.outDir = args[++i];
      else if (a === '--date') opt.date = args[++i];
      else if (a === '--json') opt.json = true;
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    if (!opt.dataDir || !opt.outDir) { console.error('missing --data or --out'); process.exit(3); }
    const r = buildSite(opt);
    if (opt.json) console.log(JSON.stringify(r, null, 2));
    else console.log(`site ${r.date}: ${r.total} entries, ${r.pages} evidence pages, ${r.diffs} diff pages -> ${r.outDir}`);
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] === 'export') {
  try {
    if (args[1] !== 'allowlist') { console.error('usage: dsh-observed export allowlist --data <data-dir> [--date YYYY-MM-DD] [--min-level L0|L1|L2] [--max-canary N] [--max-network N] [--max-observations N] [--allow-unjudgeable] [--out <file>] [--json]'); process.exit(3); }
    const opt = { minLevel: 'L1', requireJudgeable: true, maxCanary: 0, maxNetwork: 0, maxObservations: null };
    for (let i = 2; i < args.length; i++) {
      const a = args[i];
      if (a === '--data') opt.dataDir = args[++i];
      else if (a === '--date') opt.date = args[++i];
      else if (a === '--min-level') opt.minLevel = args[++i];
      else if (a === '--max-canary') opt.maxCanary = Number(args[++i]);
      else if (a === '--max-network') opt.maxNetwork = Number(args[++i]);
      else if (a === '--max-observations') opt.maxObservations = Number(args[++i]);
      else if (a === '--allow-unjudgeable') opt.requireJudgeable = false;
      else if (a === '--out') opt.out = args[++i];
      else if (a === '--json') opt.json = true;
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    if (!opt.dataDir) { console.error('missing --data'); process.exit(3); }
    const out = opt.out || null;
    const allowlist = out ? writeAllowlist(opt, out) : buildAllowlist(opt);
    if (opt.json || out) console.log(JSON.stringify({ schema: allowlist.schema, generated_at: allowlist.generated_at, source: allowlist.source, criteria: allowlist.criteria, total: allowlist.total, included_count: allowlist.included_count, excluded_count: allowlist.excluded_count, included_specs: allowlist.included.map((r) => r.spec) }, null, 2));
    else {
      console.log(`allowlist (${allowlist.source.date}, subset=${allowlist.source.subset ?? '-'}): included ${allowlist.included_count}/${allowlist.total} (min ${allowlist.criteria.min_level}+, judgeable=${allowlist.criteria.require_judgeable}, max_canary=${allowlist.criteria.max_canary_touched}, max_network=${allowlist.criteria.max_network_attempts})`);
      for (const r of allowlist.included) console.log(`  + ${r.spec}`);
      const byReason = new Map();
      for (const r of allowlist.excluded) for (const reason of r.exclusion_reasons) { const k = reason.split(':')[0].split(' ')[0]; byReason.set(k, (byReason.get(k) || 0) + 1); }
      if (byReason.size) console.log(`  excluded by: ${[...byReason.entries()].map(([k, v]) => `${k}=${v}`).join(', ')} (see --json/--out for per-package reasons)`);
    }
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] === 'leaderboard') {
  try {
    const opt = {};
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === '--data') opt.dataDir = args[++i];
      else if (a === '--date') opt.date = args[++i];
      else if (a === '--out') opt.out = args[++i];
      else if (a === '--json') opt.json = true;
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    if (!opt.dataDir) { console.error('usage: dsh-observed leaderboard --data <data-dir> [--date YYYY-MM-DD] [--out <file>] [--json]'); process.exit(3); }
    const lb = opt.out ? writeLeaderboard(opt, opt.out) : buildLeaderboard(opt);
    if (opt.json || opt.out) console.log(JSON.stringify({ schema: lb.schema, generated_at: lb.generated_at, source: lb.source, summary: lb.summary, coverage_top: (lb.axes.coverage || []).slice(0, 5).map(r => r.spec), evidence_top: (lb.axes.evidence_density || []).slice(0, 5).map(r => `${r.spec} obs=${r.observations}`), version_history_top: (lb.axes.version_history || []).slice(0, 5).map(r => `${r.package} x${r.versions_count}`) }, null, 2));
    else {
      console.log(`leaderboard (${lb.source.date}, subset=${lb.source.subset ?? '-'}): ${lb.summary.total} entries, ${lb.summary.packages} packages, judgeable ${lb.summary.judgeable}, L1=${lb.summary.reached_L1} L2=${lb.summary.reached_L2}`);
      console.log('  coverage top:', lb.axes.coverage.slice(0,5).map(r=>r.spec).join(', '));
      console.log('  evidence density top:', lb.axes.evidence_density.slice(0,5).map(r=>`${r.spec} obs=${r.observations}`).join(', '));
      console.log('  version history top:', lb.axes.version_history.slice(0,5).map(r=>`${r.package} x${r.versions_count}`).join(', '));
      console.log('  note: three axes shown separately, never composited into a total rank/score.');
    }
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] === 'lifecycle') {
  try {
    const sub = args[1];
    const opt = {};
    for (let i = 2; i < args.length; i++) {
      const a = args[i];
      if (a === '--data') opt.dataDir = args[++i];
      else if (a === '--date') opt.date = args[++i];
      else if (a === '--by-date') opt.byDate = args[++i];
      else if (a === '--spec') opt.spec = args[++i];
      else if (a === '--reason') opt.reason = args[++i];
      else if (a === '--json') opt.json = true;
      else { console.error(`unknown option: ${a}`); process.exit(3); }
    }
    if (!opt.dataDir) { console.error('missing --data'); process.exit(3); }
    let result;
    if (sub === 'supersede') result = supersedeRow(opt);
    else if (sub === 'retract') result = retractRow(opt);
    else if (sub === 'restore') result = restoreRow(opt);
    else if (sub === 'auto-supersede') result = autoSupersede(opt);
    else if (sub === 'list') result = listLifecycle(opt);
    else { console.error('usage: dsh-observed lifecycle <supersede|retract|restore|auto-supersede|list> --data <dir> ...'); process.exit(3); }
    if (opt.json) console.log(JSON.stringify(result, null, 2));
    else if (sub === 'list') { for (const r of result) console.log(`${r.date} ${r.spec}: ${r.lifecycle.status}${r.lifecycle.reason ? ` — ${r.lifecycle.reason}` : ''}`); if (!result.length) console.log('no non-active rows'); }
    else if (sub === 'auto-supersede') console.log(`auto-supersede ${result.date} -> ${result.by_date}: ${result.superseded} rows superseded, ${result.skipped_retracted.length} retracted skipped, ${result.unmatched_count} unmatched`);
    else console.log(`${result.spec}: ${result.lifecycle.status}${result.lifecycle.reason ? ` — ${result.lifecycle.reason}` : ''}`);
    process.exit(0);
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] === 'repro') {
  try {
    const sub = args[1];
    if (sub === 'sample') {
      const opt = { n: 36 };
      for (let i = 2; i < args.length; i++) {
        const a = args[i];
        if (a === '--data') opt.dataDir = args[++i];
        else if (a === '--date') opt.date = args[++i];
        else if (a === '--n') opt.n = Number(args[++i]);
        else if (a === '--out') opt.out = args[++i];
        else if (a === '--json') opt.json = true;
        else { console.error(`unknown option: ${a}`); process.exit(3); }
      }
      if (!opt.dataDir) { console.error('missing --data'); process.exit(3); }
      const index = readDatasetIndex(opt.dataDir, opt.date ?? null);
      let selection = null;
      try { selection = JSON.parse(fs.readFileSync(`${opt.dataDir}/${index.date}/selection.json`, 'utf8')); } catch {}
      const sample = pickReproSample({ index, selection, targetTotal: opt.n });
      if (opt.out) fs.writeFileSync(opt.out, sample.map((s) => s.spec).join('\n') + '\n');
      if (opt.json || opt.out) console.log(JSON.stringify({ date: index.date, n: sample.length, sample }, null, 2));
      else { console.log(`repro sample (${index.date}): ${sample.length} specs`); for (const s of sample) console.log(`  ${s.stratum} ${s.reason} ${s.spec}`); }
      process.exit(0);
    } else if (sub === 'compare') {
      const dirA = args[2], dirB = args[3];
      if (!dirA || !dirB || dirA.startsWith('--') || dirB.startsWith('--')) { console.error('usage: dsh-observed repro compare <dirA> <dirB> [--subset] [--out <file>] [--json]'); process.exit(3); }
      const opt = {};
      for (let i = 4; i < args.length; i++) {
        const a = args[i];
        if (a === '--subset') opt.subset = true;
        else if (a === '--out') opt.out = args[++i];
        else if (a === '--json') opt.json = true;
        else { console.error(`unknown option: ${a}`); process.exit(3); }
      }
      const report = compareEvidenceDirs(dirA, dirB, opt);
      if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(report, null, 2) + '\n');
      if (opt.json || opt.out) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`repro compare: common=${report.common} only_a=${report.only_a.length} only_b=${report.only_b.length} hard_mismatches=${report.hard_mismatches.length} unstable=${report.unstable.length}/${report.max_unstable} level_variance=${report.level_variance.length}/${report.max_unstable} soft_diffs=${report.soft_diffs.length} ok=${report.ok}`);
        for (const m of report.hard_mismatches.slice(0, 20)) console.log(`  HARD ${m.spec} ${m.field}: ${JSON.stringify(m.a)} -> ${JSON.stringify(m.b)}`);
        for (const u of report.unstable.slice(0, 20)) console.log(`  UNSTABLE ${u.spec} ${u.fields.join(',')} — claim withdrawn for this row (cause unstable_between_runs)`);
        for (const v of report.level_variance.slice(0, 20)) console.log(`  LEVEL ${v.spec} ${JSON.stringify(v.a)} vs ${JSON.stringify(v.b)} — asserting ${JSON.stringify(v.asserted)}`);
        for (const s of report.soft_diffs.slice(0, 20)) console.log(`  soft ${s.spec} ${s.field}: ${s.a} -> ${s.b}`);
      }
      process.exit(report.ok ? 0 : 1);
    } else { console.error('usage: dsh-observed repro <sample|compare> ...'); process.exit(3); }
  } catch (e) { console.error(`error: ${e.message}`); process.exit(3); }
}

if (args[0] !== 'scan') { console.error(`unknown command: ${args[0]}`); usage(); process.exit(3); }

const target = args[1];
if (!target || target.startsWith('--')) { console.error('missing target'); usage(); process.exit(3); }

const opt = {};
for (let i = 2; i < args.length; i++) {
  const a = args[i];
  if (a === '--json') opt.json = true;
  else if (a === '--keep-tmp') opt.keepTmp = true;
  else if (a === '--skip-deps') opt.skipDeps = true;
  else if (a === '--skip-l1') opt.skipL1 = true;
  else if (a === '--skip-preload') opt.skipPreload = true;
  else if (a === '--skip-l2') opt.skipL2 = true;
  else if (a === '--profile') opt.profile = args[++i];
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--timeout-ms') opt.timeoutMs = Number(args[++i]);
  else { console.error(`unknown option: ${a}`); process.exit(3); }
}

try {
  const ev = scanTarget(target, opt);
  const text = JSON.stringify(ev, null, 2);
  if (opt.out) fs.writeFileSync(opt.out, text + '\n');
  if (opt.json || opt.out) process.stdout.write(text + '\n');
  else {
    console.log(`${ev.package}@${ev.version ?? '?'} (${ev.host_profile})`);
    for (const p of ev.phases) console.log(`  ${p.name}: ran=${p.ran} exit=${p.exit ?? '-'}${p.reason ? ' — ' + p.reason : ''}`);
    console.log(`  observations: ${ev.observations.length}`);
    for (const o of ev.observations) console.log(`    [${o.phase}] ${o.kind} ${o.path} x${o.count}`);
    if (ev.dependencies) console.log(`  deps: declared=${ev.dependencies.declared.length} installed=${ev.dependencies.installed}${ev.dependencies.reason ? ' — ' + ev.dependencies.reason : ''}`);
    if (ev.l1) console.log(`  L1: import_ok=${ev.l1.import_ok} apply_found=${ev.l1.apply_found} completed=${ev.l1.completed} injects=[${ev.l1.injects.join(',')}] events=${ev.l1.events.length} tools=[${ev.l1.tools.join(',')}] services=${ev.l1.service_calls.length}${ev.l1.preload_attribution ? ` preload_attr=${ev.l1.preload_attribution.attributed}/${ev.l1.preload_attribution.actions}` : ''}`);
    if (ev.preload) console.log(`  preload: actions=${ev.preload.actions} attributed=${ev.preload.attributed} rate=${ev.preload.attribution_rate.toFixed(2)} kinds=[${ev.preload.kinds.join(',')}]`);
    if (ev.l2) console.log(`  L2: completed=${ev.l2.completed} tools=[${ev.l2.tools_registered.join(',')}] invoked=${ev.l2.invoke?.succeeded_tools ?? 0}/${ev.l2.invoke?.attempted_tools ?? 0} events=${ev.l2.invoke?.succeeded_events ?? 0}/${ev.l2.invoke?.attempted_events ?? 0}${ev.l2.preload_attribution ? ` preload_attr=${ev.l2.preload_attribution.attributed}/${ev.l2.preload_attribution.actions}` : ''}`);
    console.log(`  canary touched: ${ev.canary.touched}/${ev.canary.injected}${ev.canary.touched_paths.length ? ' (' + ev.canary.touched_paths.join(', ') + ')' : ''}`);
    console.log(`  coverage: judgeable=${ev.coverage.judgeable} levels=[${ev.coverage.levels_reached.join(',')}]`);
    console.log(`  reproduce: ${ev.reproduce}`);
  }
  if (!ev.coverage.judgeable) process.exit(2);
  process.exit(ev.observations.length ? 1 : 0);
} catch (e) {
  if (e.code === 'EPLATFORM') { console.error(e.message); process.exit(2); }
  console.error(`error: ${e.message}`);
  process.exit(3);
}
