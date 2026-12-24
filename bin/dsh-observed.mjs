#!/usr/bin/env node
import fs from 'node:fs';
import { scanTarget } from '../lib/scan.mjs';

function usage() {
  console.log(`dsh-observed — declaration vs behavior evidence for dsh plugins

Usage:
  dsh-observed scan <pkg[@version]|tgz|dir> [--profile dsh@0.2.x] [--json] [--out <file>] [--keep-tmp] [--skip-deps] [--skip-l1] [--skip-preload] [--skip-l2]

Exit codes: 0 completed+judgeable | 1 completed with observations | 2 not executed | 3 internal error
Sandbox requires Linux (bwrap + strace). On Windows: run inside WSL.
`);
}

const args = process.argv.slice(2);
if (args[0] === '-h' || args[0] === '--help' || args.length === 0) { usage(); process.exit(args.length === 0 ? 2 : 0); }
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
