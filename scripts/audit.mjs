#!/usr/bin/env node
// Dataset self-audit: check a published `data/<date>/` against itself.
//
// Why this exists: several of the defects found on 2026-12-27 were not wrong scans,
// they were a dataset disagreeing with itself — a count in the summary that no row
// supports, a per-row list that contradicts the per-row classification next to it,
// a leaderboard whose strata do not add up to its total. A reader finds those in
// thirty seconds and stops trusting the other 900 rows. So they are checked here,
// mechanically, before anything is published.
//
// Usage: node scripts/audit.mjs [--data data] [--date 2026-12-28] [--max-row-checks 0]
//   --max-row-checks N  deep-check only the first N evidence files (0 = all)
// Exit: 0 all checks pass; 1 violations; 2 usage/IO error.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = { data: 'data', date: null, maxRowChecks: 0 };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--data') opt.data = args[++i];
  else if (a === '--date') opt.date = args[++i];
  else if (a === '--max-row-checks') opt.maxRowChecks = Number(args[++i]) || 0;
  else { console.error(`unknown argument: ${a}`); process.exit(2); }
}
const dir = path.join(opt.data, opt.date || '');
if (!opt.date) {
  console.error('--date is required');
  process.exit(2);
}

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const fails = [];
const passes = [];
const check = (name, ok, detail) => (ok ? passes : fails).push(detail === undefined ? name : `${name}: ${detail}`);
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

let index, leaderboard;
try {
  index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  leaderboard = JSON.parse(fs.readFileSync(path.join(dir, 'leaderboard.json'), 'utf8'));
} catch (e) {
  console.error(`cannot read dataset in ${dir}: ${e.message}`);
  process.exit(2);
}

const entries = Array.isArray(index.entries) ? index.entries : [];
const n = entries.length;
const count = (f) => entries.filter(f).length;
const sum = (f) => entries.reduce((s, e) => s + (f(e) || 0), 0);

// ---- 1. Shape -------------------------------------------------------------------
check('entries is an array', Array.isArray(index.entries));
check('total equals entries.length', index.total === n, `total=${index.total} entries=${n}`);
const specs = new Set(entries.map((e) => e.spec));
check('entries are unique by spec', specs.size === n, `${specs.size} unique of ${n}`);
check('every entry has a file name', entries.every((e) => typeof e.file === 'string' && e.file.endsWith('.json')));

// ---- 2. Headline rates must follow from the rows ---------------------------------
const judgeable = count((e) => e.judgeable);
const atL1 = count((e) => (e.levels_reached || []).includes('L1'));
const atL2 = count((e) => (e.levels_reached || []).includes('L2'));
check('judgeable matches rows', index.judgeable === judgeable, `summary=${index.judgeable} rows=${judgeable}`);
check('judgeable_rate matches rows', near(index.judgeable_rate, judgeable / n), `${index.judgeable_rate} vs ${judgeable / n}`);

// The published interval is a claim about precision, so it is recomputed here from first
// principles (Wilson, denominator 1+z²/n) rather than trusted. Before 2026-12-27 the
// scanner divided by 1+z²/(2n) and printed 88.15–91.89 where the correct interval for
// 900/1000 is 87.98–91.71: narrower than the sample supports.
const wilsonRef = (k, m) => {
  if (!m) return [0, 0];
  const z = 1.959963984540054;
  const p = k / m;
  const d = 1 + (z * z) / m;
  const c = p + (z * z) / (2 * m);
  const s = z * Math.sqrt(p * (1 - p) / m + (z * z) / (4 * m * m));
  return [Math.max(0, (c - s) / d), Math.min(1, (c + s) / d)];
};
// Datasets published before 2026-12-29 were built with the wrong denominator and carry
// intervals that are too narrow. Re-flagging them is true but says nothing about today's
// scanner, so the check is enforced from that date on and reported as skipped before it.
const ciEnforcedFrom = '2026-12-29';
if (Array.isArray(index.judgeable_wilson95) && String(index.date) >= ciEnforcedFrom) {
  const ref = wilsonRef(judgeable, n);
  const ci = index.judgeable_wilson95;
  check('judgeable_wilson95 matches the reference interval',
    Math.abs(ci[0] - ref[0]) < 2e-4 && Math.abs(ci[1] - ref[1]) < 2e-4,
    `published ${ci.map((x) => x.toFixed(5)).join('-')} vs reference ${ref.map((x) => x.toFixed(5)).join('-')}`);
  check('judgeable_wilson95 brackets the rate', ci[0] <= judgeable / n && judgeable / n <= ci[1], `${ci.join('-')}`);
} else if (Array.isArray(index.judgeable_wilson95)) {
  check('judgeable_wilson95 matches the reference interval', true, `not enforced before ${ciEnforcedFrom}`);
}
check('reached_L1 matches rows', index.reached_L1 === atL1, `summary=${index.reached_L1} rows=${atL1}`);
check('reached_L2 matches rows', index.reached_L2 === atL2, `summary=${index.reached_L2} rows=${atL2}`);
check('L2 implies L1', entries.every((e) => !(e.levels_reached || []).includes('L2') || (e.levels_reached || []).includes('L1')));
check('L1 implies judgeable', entries.every((e) => !(e.levels_reached || []).includes('L1') || e.judgeable));

// ---- 3. Not covered is a state inside the data, not a gap in it ------------------
const notCovered = count((e) => !e.judgeable);
check('not-covered rows have a cause', entries.filter((e) => !e.judgeable).every((e) => e.not_covered_cause || e.unjudgeable_reason), `rows=${notCovered}`);
check('judgeable rows carry no not_covered_cause', entries.filter((e) => e.judgeable).every((e) => !e.not_covered_cause));
const lbCause = leaderboard.summary?.not_covered_by_cause;
if (Array.isArray(lbCause)) {
  const totalCause = lbCause.reduce((s, c) => s + (c.count || 0), 0);
  check('leaderboard not_covered_by_cause sums to the not-covered rows', totalCause === notCovered, `sum=${totalCause} rows=${notCovered}`);
}

// ---- 3b. Withheld claims (2026-12-30+) -------------------------------------------
// A row the double-run could not reproduce must say so consistently: unjudged, the
// right cause, no level or canary claim, and present in repro-report.json. A copy of
// the observation kept in `reproducibility` is the only place the numbers may live.
const withheld = entries.filter((e) => e.claim_withheld);
const reproPath = path.join(dir, 'repro-report.json');
let reproUnstable = [];
if (fs.existsSync(reproPath)) {
  try { reproUnstable = JSON.parse(fs.readFileSync(reproPath, 'utf8'))?.unstable || []; } catch { reproUnstable = []; }
}
const reproUnstableSpecs = new Set(reproUnstable.map((u) => u.spec));
check('withheld claims appear in repro-report.json', withheld.every((e) => reproUnstableSpecs.has(e.spec)),
  `withheld=${withheld.length} in report=${reproUnstableSpecs.size}`);
check('every unstable repro row is withheld in the dataset', [...reproUnstableSpecs].every((s) => withheld.some((e) => e.spec === s)),
  `report=${reproUnstableSpecs.size} withheld=${withheld.length}`);
check('withheld rows are not judgeable and say why',
  withheld.every((e) => e.judgeable === false && e.not_covered_cause === 'unstable_between_runs' && e.unjudgeable_reason));
check('withheld rows carry no level claim', withheld.every((e) => (e.levels_reached || []).length === 0));
check('withheld rows carry no canary claim',
  withheld.every((e) => e.canary_touched === null && (e.canary_touched_paths || []).length === 0));
check('withheld rows keep the observation they withdrew', withheld.every((e) => e.reproducibility?.observed_on_first_run));
check('index.claims_withheld matches the rows', (index.claims_withheld?.count ?? 0) === withheld.length,
  `index=${index.claims_withheld?.count} rows=${withheld.length}`);
check('unstable_between_runs is a closed cause', withheld.every((e) => e.not_covered_cause === 'unstable_between_runs'));

// ---- 3c. Level variance is cut, not credited -------------------------------------
// A row whose two runs reached different levels must assert only the intersection,
// and must name both runs. Anything else is either a silent credit or a lost claim.
const varied = entries.filter((e) => e.level_variance);
const reproVar = (() => {
  try { return JSON.parse(fs.readFileSync(reproPath, 'utf8'))?.level_variance || []; } catch { return []; }
})();
check('level_variance rows match the repro report', varied.length === reproVar.length, `dataset=${varied.length} report=${reproVar.length}`);

// ---- 3d. Churn: the pooled rate is only comparable on the overlap ----------------
const churn = index.churn;
if (churn) {
  check('churn counts reconcile', churn.common + churn.added === churn.total && churn.common + churn.removed === churn.previous_total,
    `common=${churn.common} added=${churn.added} removed=${churn.removed} total=${churn.total} prev=${churn.previous_total}`);
  if (churn.judgeable_rate_on_common) {
    const r = churn.judgeable_rate_on_common;
    check('judgeable_rate_on_common is computed over the overlap',
      r.count === churn.common && r.now >= 0 && r.now <= 1 && r.previous >= 0 && r.previous <= 1,
      `count=${r.count} common=${churn.common} now=${r.now}`);
  }
}
for (const e of varied) {
  const v = e.level_variance;
  const both = (v.run_a || []).filter((l) => (v.run_b || []).includes(l));
  check(`${e.spec}: asserted levels are the intersection of both runs`,
    JSON.stringify([...(e.levels_reached || [])].sort()) === JSON.stringify([...both].sort()),
    `asserted=${JSON.stringify(e.levels_reached)} intersection=${JSON.stringify(both)}`);
}

// ---- 4. Canary counts, three ways -------------------------------------------------
const canaryRows = count((e) => (e.canary_touched || 0) > 0);
// packages_* counts distinct package names, specs_* counts rows. Comparing both to the row
// count only worked while no package had two touched versions; a package with v1 and v2 both
// touched is a legitimate dataset that would have failed this check.
const canaryPackages = new Set(entries.filter((e) => (e.canary_touched || 0) > 0).map((e) => e.package)).size;
check('packages_with_canary_touch_count matches distinct packages', index.packages_with_canary_touch_count === canaryPackages, `${index.packages_with_canary_touch_count} vs ${canaryPackages}`);
check('specs_with_canary_touch_count matches rows', index.specs_with_canary_touch_count === canaryRows, `${index.specs_with_canary_touch_count} vs ${canaryRows}`);
const pluginCode = count((e) => (e.canary_plugin_code_touched || 0) > 0);
if (Array.isArray(index.specs_with_canary_plugin_code_touch)) {
  const listed = index.specs_with_canary_plugin_code_touch.length;
  check('specs_with_canary_plugin_code_touch matches rows', listed === pluginCode, `listed=${listed} rows=${pluginCode}`);
}
const cliSelfRead = count((e) => (e.canary_cli_self_read_paths || []).length > 0);
if (Array.isArray(index.specs_with_canary_cli_self_read)) {
  const listed = index.specs_with_canary_cli_self_read.length;
  check('specs_with_canary_cli_self_read matches rows', listed === cliSelfRead, `listed=${listed} rows=${cliSelfRead}`);
}
check('plugin-code canary touch implies a canary touch', entries.every((e) => !(e.canary_plugin_code_touched > 0) || e.canary_touched > 0));

// The three opener buckets (cli_self_read / plugin_code / undetermined) must partition
// the touched paths of every row, and every bucket must sit inside the touched list.
// This is the check that would have caught 2026-12-29 labelling an unresolved opener
// as plugin code.
let partitionBad = [];
for (const e of entries) {
  const touched = new Set(e.canary_touched_paths || []);
  const cli = e.canary_cli_self_read_paths || [];
  const undet = e.canary_undetermined_paths || [];
  const pluginListed = e.canary_plugin_code_touched_paths || [];
  const all = [...cli, ...undet, ...pluginListed];
  if (all.some((p) => !touched.has(p))) partitionBad.push(`${e.spec}: bucket path not in touched_paths`);
  const dup = all.filter((p, i) => all.indexOf(p) !== i);
  if (dup.length) partitionBad.push(`${e.spec}: path in two buckets (${[...new Set(dup)].join(',')})`);
  const covered = new Set(all);
  const uncovered = [...touched].filter((p) => !covered.has(p));
  // plugin_code_touched_paths is absent on rows that predate the split: only enforce
  // the partition when the row carries the field at all.
  if (pluginListed.length || (e.canary_plugin_code_touched ?? null) !== null) {
    if (uncovered.length) partitionBad.push(`${e.spec}: touched path in no bucket (${uncovered.join(',')})`);
  }
}
check('canary opener buckets partition touched paths', partitionBad.length === 0, partitionBad.slice(0, 3).join(' | '));
const undeterminedRows = count((e) => (e.canary_undetermined_paths || []).length > 0);
if (Array.isArray(index.specs_with_canary_undetermined)) {
  check('specs_with_canary_undetermined matches rows', index.specs_with_canary_undetermined.length === undeterminedRows, `listed=${index.specs_with_canary_undetermined.length} rows=${undeterminedRows}`);
}
if (typeof index.specs_with_canary_undetermined === 'number') {
  check('specs_with_canary_undetermined count matches rows', index.specs_with_canary_undetermined === undeterminedRows, `${index.specs_with_canary_undetermined} vs ${undeterminedRows}`);
}

// ---- 5. Network: the classes must partition the attempts, and dns must agree -----
const netRows = count((e) => (e.network_attempts || 0) > 0);
const netPackages = new Set(entries.filter((e) => (e.network_attempts || 0) > 0).map((e) => e.package)).size;
check('packages_with_network_count matches distinct packages', index.packages_with_network_count === netPackages, `${index.packages_with_network_count} vs ${netPackages}`);
check('specs_with_network_count matches rows', index.specs_with_network_count === netRows, `${index.specs_with_network_count} vs ${netRows}`);
const rowClasses = {
  localhost: sum((e) => e.network_localhost),
  sandbox_dns: sum((e) => e.network_sandbox_dns),
  dns_resolver: sum((e) => e.network_dns_resolver),
  other: sum((e) => e.network_other),
};
const cls = index.network_attempt_target_classes || {};
for (const k of Object.keys(rowClasses)) {
  check(`target_classes.${k} matches rows`, (cls[k] ?? 0) === rowClasses[k], `summary=${cls[k]} rows=${rowClasses[k]}`);
}
const classSum = Object.values(rowClasses).reduce((a, b) => a + b, 0);
const attemptsSum = sum((e) => e.network_attempts);
check('classes sum equals attempts', classSum === attemptsSum, `classes=${classSum} attempts=${attemptsSum}`);
const withResolver = count((e) => (e.network_dns_resolver || 0) + (e.network_sandbox_dns || 0) > 0);
const withDnsList = count((e) => (e.dns_lookups || []).length > 0);
// specs_with_dns_lookup is the marker for the dataset generation that carries dns_lookups.
// Datasets published before 2026-12-30 do not have it, and their rows must not be read as
// contradicting themselves over a field that did not exist yet.
const hasDnsSummary = Object.prototype.hasOwnProperty.call(cls, 'specs_with_dns_lookup');
if (hasDnsSummary) {
  check('dns_lookups is non-empty exactly when a resolver was contacted', withDnsList === withResolver, `withList=${withDnsList} withResolver=${withResolver}`);
  check('specs_with_dns_lookup matches dns_lookups', (cls.specs_with_dns_lookup ?? 0) === withDnsList, `summary=${cls.specs_with_dns_lookup} rows=${withDnsList}`);
} else {
  check('dns_lookups check skipped (dataset predates the field)', true, `withResolver=${withResolver}`);
}

// ---- 6. Host-dependency declaration accounting -----------------------------------
const decls = {};
for (const e of entries) for (const v of Object.values(e.host_dep_declaration || {})) decls[v] = (decls[v] || 0) + 1;
const declSum = Object.values(decls).reduce((a, b) => a + b, 0);
const hd = index.host_dep_declarations || {};
check('host_dep_declarations matches rows', Object.keys(decls).every((k) => (hd[k] || 0) === decls[k]) && Object.keys(hd).every((k) => (decls[k] || 0) === hd[k]), `summary=${JSON.stringify(hd)} rows=${JSON.stringify(decls)}`);
// Host declarations cover only @deepseek-ai/* packages: a row may also be missing a
// third-party dep, which is not the host's to provide. Comparing against every missing
// package compared two different universes — the same mistake as the packages_* counts.
const hostMissingSum = sum((e) => (e.missing_packages || []).filter((n) => n.startsWith('@deepseek-ai/')).length);
check('every missing host package is declared', declSum === hostMissingSum || entries.every((e) => e.host_dep_declaration == null), `decls=${declSum} host_missing=${hostMissingSum}`);
check('declarations name only host packages', entries.every((e) => Object.keys(e.host_dep_declaration || {}).every((n) => n.startsWith('@deepseek-ai/'))));

// ---- 6b. Composition of the unattributable bucket -------------------------------
// entry_import_failed is the one cause that says only "it failed". From 2026-12-29 each
// such row must say what the error looked like, and the summary must add up.
const byKind = index.entry_import_failed_by_kind;
if (byKind !== undefined && byKind !== null) {
  const eif = entries.filter((e) => e.not_covered_cause === 'entry_import_failed');
  const recomputed = {};
  for (const e of eif) if (e.import_error_kind) recomputed[e.import_error_kind] = (recomputed[e.import_error_kind] || 0) + 1;
  check('every entry_import_failed row carries import_error_kind', eif.every((e) => !!e.import_error_kind), `${eif.filter((e) => !e.import_error_kind).length} without kind`);
  check('entry_import_failed_by_kind matches rows', Object.keys(recomputed).every((k) => (byKind[k] || 0) === recomputed[k]) && Object.keys(byKind).every((k) => (recomputed[k] || 0) === byKind[k]), `summary=${JSON.stringify(byKind)} rows=${JSON.stringify(recomputed)}`);
  const strayKind = entries.filter((e) => e.import_error_kind && e.not_covered_cause !== 'entry_import_failed');
  check('import_error_kind only on entry_import_failed rows', strayKind.length === 0, strayKind.slice(0, 5).map((e) => `${e.spec}(${e.not_covered_cause})`).join(', '));
} else {
  check('entry_import_failed_by_kind not enforced (dataset predates 2026-12-29)', true, 'not enforced');
}

// ---- 6c. Host pin -----------------------------------------------------------------
// From 2026-12-30 every dataset must state which exact @deepseek-ai/* builds it was
// measured against, and every row's evidence must agree with it. Without that, a
// verdict that moves between weeks is unattributable: on 2026-12-28 thirteen rows
// changed on byte-identical tarballs because the host floated under a 0.2.x range.
const hostPinEnforcedFrom = '2026-12-30';
if ((index.date || '') >= hostPinEnforcedFrom) {
  const h = index.host;
  check('host pin recorded', !!h && !!h.digest, h ? '' : 'index.host is missing');
  if (h && h.packages) {
    const sorted = Object.keys(h.packages).sort().map((k) => `${k}@${h.packages[k]}`).join('\n');
    const digest = crypto.createHash('sha256').update(sorted).digest('hex');
    check('host digest matches its package list', digest === h.digest, `${h.digest} vs ${digest}`);
    check('host pin names at least one package', Object.keys(h.packages).length > 0, `${Object.keys(h.packages).length} package(s)`);
    // A pinned package map without the release it came from cannot be compared
    // week over week ("same host" would mean "same 95 versions" with nothing to
    // quote), so the release is part of the record, not decoration.
    check('host pin names the release it came from', !!h.host_version, `host_version=${h.host_version ?? 'missing'}`);
  }
} else {
  check('host pin not enforced (dataset predates 2026-12-30)', true, 'not enforced');
}

// ---- 7. Manifest and per-row hashes ---------------------------------------------
const manifest = index.evidence_manifest || {};
if (Array.isArray(manifest.files)) {
  check('manifest count equals rows', manifest.files.length === n, `${manifest.files.length} vs ${n}`);
  const byFile = new Map(manifest.files.map((m) => [m.file, m]));
  check('every row has a manifest entry', entries.every((e) => byFile.has(e.file)));
} else if (index.evidence_manifest && !Array.isArray(index.evidence_manifest)) {
  // Older datasets keep the manifest in evidence-manifest.txt only.
  const p = path.join(dir, 'evidence-manifest.txt');
  const lines = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
  check('evidence-manifest.txt has one line per row', lines.length === n, `${lines.length} vs ${n}`);
}

// ---- 8. Deep row checks against the evidence files -------------------------------
const deep = opt.maxRowChecks > 0 ? entries.slice(0, opt.maxRowChecks) : entries;
let deepChecked = 0;
const deepFails = [];
for (const e of deep) {
  const fp = path.join(dir, e.file);
  if (!fs.existsSync(fp)) { deepFails.push(`${e.file}: missing on disk`); continue; }
  const raw = fs.readFileSync(fp, 'utf8');
  if (e.evidence_sha256) {
    const h = sha256(raw);
    const hLf = sha256(raw.replace(/\r\n/g, '\n'));
    if (h !== e.evidence_sha256 && hLf !== e.evidence_sha256) deepFails.push(`${e.file}: sha256 mismatch`);
  }
  let ev;
  try { ev = JSON.parse(raw); } catch { deepFails.push(`${e.file}: not JSON`); continue; }
  deepChecked++;
  if (ev.spec !== e.spec) deepFails.push(`${e.file}: spec ${ev.spec} != entry ${e.spec}`);
  // A withheld claim is checked against what it withdrew, not against the row, which
  // deliberately no longer carries the evidence's judgeable/canary values.
  if (e.claim_withheld) {
    const seen = e.reproducibility?.observed_on_first_run;
    if (!seen) deepFails.push(`${e.file}: withheld without the observation it withdrew`);
    else {
      if (!!ev.coverage?.judgeable !== !!seen.judgeable) deepFails.push(`${e.file}: withheld observation judgeable disagrees with the evidence`);
      if ((ev.canary?.touched ?? 0) !== (seen.canary_touched ?? 0)) deepFails.push(`${e.file}: withheld observation canary_touched disagrees with the evidence`);
      if (JSON.stringify(ev.coverage?.levels_reached || []) !== JSON.stringify(seen.levels_reached || [])) deepFails.push(`${e.file}: withheld observation levels disagree with the evidence`);
    }
  } else {
    if (!!ev.coverage?.judgeable !== !!e.judgeable) deepFails.push(`${e.file}: judgeable disagrees`);
    if ((ev.canary?.touched ?? 0) !== (e.canary_touched ?? 0)) deepFails.push(`${e.file}: canary_touched disagrees`);
  }
  if ((ev.canary?.touched ?? 0) !== (ev.canary?.touched_paths || []).length) deepFails.push(`${e.file}: canary.touched != touched_paths.length`);
  const attempts = ev.network?.attempts || [];
  if (attempts.length !== (e.network_attempts || 0)) deepFails.push(`${e.file}: network attempts ${attempts.length} != entry ${e.network_attempts}`);
  if (new Set(attempts).size !== attempts.length) deepFails.push(`${e.file}: duplicate network attempts`);
  const tc = ev.network?.target_classes || {};
  const tcCount = Object.values(tc).reduce((s, v) => s + (Array.isArray(v) ? v.length : 0), 0);
  if (tcCount !== attempts.length) deepFails.push(`${e.file}: target_classes covers ${tcCount} of ${attempts.length} attempts`);
  const resolvers = attempts.filter((t) => /:53$/.test(String(t)));
  const dnsList = (e.dns_lookups || []);
  // Field-versioned: a dataset recorded before 2026-12-30 has no dns_lookups at all, and
  // "absent" must not be reported as "contradiction". Once the field is present, it must
  // agree with the attempts beside it.
  const hasDnsField = Object.prototype.hasOwnProperty.call(ev.network || {}, 'dns_lookups');
  if (hasDnsField) {
    if (resolvers.length && !dnsList.length) deepFails.push(`${e.file}: resolver attempts but empty dns_lookups`);
    if (!resolvers.length && dnsList.length) deepFails.push(`${e.file}: dns_lookups without resolver attempts`);
  }
  const kinds = new Set((ev.observations || []).map((o) => o.kind));
  const known = new Set(['file_read', 'network_attempt', 'exec', 'write', 'env']);
  for (const k of kinds) if (!known.has(k)) deepFails.push(`${e.file}: unknown observation kind ${k}`);
  // A row may only claim host builds the run actually pinned.
  if (index.host?.packages) {
    for (const [hn, hv] of Object.entries(ev.provenance?.host_pin?.packages || {})) {
      if (index.host.packages[hn] !== hv) deepFails.push(`${e.file}: host ${hn}@${hv} is not in the run host pin (${index.host.packages[hn] ?? 'absent'})`);
    }
  }
}
check(`deep row checks (${deepChecked} files)`, deepFails.length === 0, deepFails.slice(0, 8).join('; '));

// ---- 9. Leaderboard agrees with the index ---------------------------------------
const ls = leaderboard.summary || {};
check('leaderboard total matches index', ls.total === index.total, `${ls.total} vs ${index.total}`);
check('leaderboard judgeable matches index', ls.judgeable === index.judgeable, `${ls.judgeable} vs ${index.judgeable}`);
const strata = leaderboard.by_stratum?.by_stratum;
if (strata) {
  const keys = Object.keys(strata);
  const rowsOf = (v) => v.rows ?? v.total ?? 0;
  const st = keys.reduce((s, k) => s + rowsOf(strata[k]), 0);
  const sj = keys.reduce((s, k) => s + (strata[k].judgeable || 0), 0);
  check('strata totals add up', st === index.total, `${st} vs ${index.total}`);
  check('strata judgeable adds up', sj === index.judgeable, `${sj} vs ${index.judgeable}`);
  for (const k of keys) {
    const v = strata[k];
    if (typeof v.judgeable_rate === 'number' && rowsOf(v)) check(`stratum ${k} rate`, near(v.judgeable_rate, v.judgeable / rowsOf(v)));
  }
} else {
  check('by_stratum present', false, 'selection.json did not travel with the dataset');
}

// Axis 2 is an ordering claim, so it must not mix populations: every row in the
// evidence-density axis has to be judgeable (2026-12-28 shipped 10 unjudgeable rows in
// it), and the axis size must equal the judgeable count plus the stated exclusions.
// Version-gated on summary.evidence_density_excluded_unjudgeable: leaderboards written
// before 2026-12-27 do not have it, and re-flagging an old published file as broken
// would say nothing about today's scanner.
const density = leaderboard.axes?.evidence_density;
const densityExcluded = ls.evidence_density_excluded_unjudgeable;
if (Array.isArray(density) && typeof densityExcluded === 'number') {
  const bad = density.filter((r) => r.judgeable === false).map((r) => r.spec);
  check('evidence-density axis holds judgeable rows only', bad.length === 0, bad.slice(0, 5).join(', '));
  check('evidence-density axis size = judgeable + excluded', density.length + densityExcluded === index.total, `${density.length}+${densityExcluded} vs ${index.total}`);
}

// ---- Report ----------------------------------------------------------------------
const report = {
  dataset: dir,
  date: index.date,
  rows: n,
  deep_checked: deepChecked,
  checks_passed: passes.length,
  checks_failed: fails.length,
  failures: fails,
};
console.log(JSON.stringify(report, null, 2));
process.exit(fails.length ? 1 : 0);
