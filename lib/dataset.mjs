// M2 dataset generator: batch evidence dir -> data/<date>/<pkg>@<ver>.json + index.json
// Pure filesystem transform over evidence@1 files. No scanning here — reuses batch.mjs output.
// Invalid / duplicate / non-evidence files are reported, never silently dropped.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { defaultLifecycle } from './lifecycle.mjs';

export function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Deterministic evidence manifest: `sha256  file` lines sorted by file name. */
export function buildEvidenceManifest(evidenceFiles) {
  const sorted = [...evidenceFiles].sort((a, b) => a.file.localeCompare(b.file));
  const text = sorted.map((f) => `${f.sha256}  ${f.file}\n`).join('');
  return { algorithm: 'sha256', files: sorted, manifestText: text, manifestSha256: sha256Text(text) };
}

export function safeName(spec) {
  return String(spec).replace(/[^A-Za-z0-9._-]+/g, '_');
}

/**
 * The host build a date directory was measured against.
 * Written as data/<date>/host.json by scripts/host-release.mjs from one
 * @deepseek-ai/dsh release (lib/host-release.mjs) before anything is scanned, so
 * the record cannot be reconstructed differently later. Datasets produced while
 * the host was still floating (before 2026-12-30) have no such file, and
 * index.host stays null rather than being back-filled with a guess.
 */
export function readHostBlock(dateDir) {
  try {
    const p = path.join(dateDir, 'host.json');
    if (!fs.existsSync(p)) return null;
    const h = JSON.parse(fs.readFileSync(p, 'utf8'));
    return h && typeof h === 'object' && h.packages ? h : null;
  } catch { return null; }
}

// Wilson score interval. The denominator is 1 + z²/n, NOT 1 + z²/(2n): until 2026-12-27
// this read z²/(2n), which divided by a number that was too small and produced intervals
// slightly too narrow (900/1000 published as 88.15–91.89 instead of 87.98–91.71 — a
// 0.17pp overstatement of precision, larger on small denominators). Understating
// uncertainty is the one direction this project cannot afford.
export function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.959963984540054;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt(p * (1 - p) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

function todayISO(date) {
  const d = date ? new Date(date + 'T00:00:00Z') : new Date();
  if (Number.isNaN(d.getTime())) throw new Error(`invalid date: ${date}`);
  return d.toISOString().slice(0, 10);
}

/**
 * Rows whose behaviour the double-run could not reproduce, as recorded in
 * data/<date>/repro-report.json. Written by `repro compare` before this build,
 * so a row whose canary/network behaviour moved between two runs of the same
 * tarball is not asserted at all: it becomes Not covered / unstable_between_runs
 * with the observed values kept in `reproducibility` for the record.
 * 2026-12-30: dshmarket@1.89.1 read the fake ~/.npmrc in one run (136
 * observations) and did nothing in the other (3), so the canary hit described
 * whether its index fetch worked, not the plugin.
 */
export function readReproUnstable(dateDir) {
  const p = path.join(dateDir, 'repro-report.json');
  const out = { unstable: new Map(), levelVariance: new Map() };
  if (!fs.existsSync(p)) return out;
  let report;
  try { report = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return out; }
  for (const u of report?.unstable || []) {
    if (u?.spec) out.unstable.set(u.spec, u);
  }
  for (const v of report?.level_variance || []) {
    if (v?.spec) out.levelVariance.set(v.spec, v);
  }
  return out;
}

function entryFor(ev, file, evidenceSha256 = null) {
  const attempts = Array.isArray(ev.network?.attempts) ? ev.network.attempts : [];
  const local = [], sandboxDns = [], dnsResolver = [], other = [];
  for (const t of attempts) {
    const s = String(t);
    if (/^10\.255\.255\.254:/.test(s)) sandboxDns.push(s);
    else if (/:53$/.test(s)) dnsResolver.push(s);
    else if (/^(127\.|::1|\[::1\]|localhost)/.test(s)) local.push(s);
    else other.push(s);
  }
  const prov = ev.provenance || null;
  return {
    package: ev.package,
    version: ev.version ?? null,
    spec: ev.spec ?? `${ev.package}@${ev.version ?? ''}`,
    file,
    evidence_sha256: evidenceSha256 ?? ev.__evidenceSha256 ?? null,
    tarball_sha256: ev.tarball_sha256 ?? null,
    scanner_commit: prov?.scanner?.git_commit ?? null,
    scanner_version: prov?.scanner?.version ?? null,
    provenance: prov,
    // judgeable means at least L0 (entry imported); it does NOT imply L1.
    judgeable: !!ev.coverage?.judgeable,
    levels_reached: ev.coverage?.levels_reached || [],
    unjudgeable_reason: ev.coverage?.unjudgeable_reason ?? null,
    // Machine-readable reason *inside* the Not covered state (never a fourth state).
    not_covered_cause: ev.coverage?.not_covered_cause ?? null,
    missing_packages: ev.coverage?.missing_packages ?? [],
    // Only on cause=entry_import_failed: what the error looked like, mechanically. Absent
    // on rows that predate 2026-12-29 and on every row with an attributed cause.
    import_error_kind: ev.coverage?.import_error_kind ?? null,
    // Where each unresolved host package sits in the plugin's manifest: peer / dev /
    // dependency / optional / none. Absent on rows that predate 2026-12-29.
    host_dep_declaration: ev.coverage?.host_dep_declaration ?? null,
    observations: Array.isArray(ev.observations) ? ev.observations.length : 0,
    canary_touched: ev.canary?.touched ?? 0,
    canary_touched_paths: ev.canary?.touched_paths || [],
    canary_touched_by_phase: ev.canary?.touched_by_phase || null,
    // Opener split of the same fact: plugin code vs a spawned external CLI reading
    // its own config (docker/git/kubectl). Absent on rows that predate 2026-12-29.
    canary_plugin_code_touched: ev.canary?.plugin_code_touched ?? null,
    canary_plugin_code_touched_paths: ev.canary?.plugin_code_touched_paths ?? [],
    canary_cli_self_read_paths: ev.canary?.cli_self_read_paths ?? [],
    // Opened by a process whose image we never resolved: not the plugin's read, not the CLI's.
    canary_undetermined_paths: ev.canary?.undetermined_paths ?? [],
    canary_touched_openers: ev.canary?.touched_openers ?? null,
    canary_cli_self_read_openers: ev.canary?.cli_self_read_openers ?? null,
    toolchain_canary_touched_paths: ev.canary?.toolchain_touched_paths || [],
    network_attempts: attempts.length,
    network_localhost: local.length,
    network_sandbox_dns: sandboxDns.length,
    network_dns_resolver: dnsResolver.length,
    network_other: other.length,
    // Resolver addresses this row contacted on port 53, derived from the same attempts
    // list that produced network_dns_resolver above, so the two can never disagree. The
    // queried name is not observable from strace; the address is the whole fact.
    dns_lookups: [...new Set([...dnsResolver, ...sandboxDns])].sort(),
    host_profile: ev.host_profile ?? null,
    reproduce: ev.reproduce ?? null,
    generated_at: ev.generated_at ?? null,
    lifecycle: defaultLifecycle(),
  };
}

/**
 * How much of this week's population is actually last week's.
 * Until 2026-12-29 the selection was re-picked from a fresh catalog every run, and
 * 129 of 1000 specs changed while the headline rate moved 91.2% -> 89.9%. The rate
 * was describing a different set of plugins, not a change in the ecosystem. Reporting
 * the overlap, and the rate on the overlap, makes the comparison mean what it looks
 * like it means.
 */
export function churnVsPrevious(outDir, date, entries) {
  let prevDate = null;
  try {
    prevDate = fs.readdirSync(outDir)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < date)
      .sort().pop() || null;
  } catch { return null; }
  if (!prevDate) return null;
  let prev;
  try { prev = JSON.parse(fs.readFileSync(path.join(outDir, prevDate, 'index.json'), 'utf8')); } catch { return null; }
  const prevEntries = Array.isArray(prev.entries) ? prev.entries : null;
  if (!prevEntries) return null;
  const prevBySpec = new Map(prevEntries.map((e) => [e.spec, e]));
  const nowBySpec = new Map(entries.map((e) => [e.spec, e]));
  const common = [...nowBySpec.keys()].filter((s) => prevBySpec.has(s));
  const added = [...nowBySpec.keys()].filter((s) => !prevBySpec.has(s));
  const removed = [...prevBySpec.keys()].filter((s) => !nowBySpec.has(s));
  const nowJ = common.filter((s) => nowBySpec.get(s).judgeable).length;
  const prevJ = common.filter((s) => prevBySpec.get(s).judgeable).length;
  // Same package name, different version: the population looks stable but the bytes
  // under test changed, so it is churn even though the spec sets look familiar.
  const pkgOf = (spec) => String(spec).slice(0, String(spec).lastIndexOf('@'));
  const prevPkgs = new Set(prevEntries.map((e) => pkgOf(e.spec)));
  const nowVerChanged = entries.filter((e) => prevPkgs.has(pkgOf(e.spec)) && !prevBySpec.has(e.spec));
  return {
    previous_date: prevDate,
    previous_total: prevEntries.length,
    total: entries.length,
    common: common.length,
    added: added.length,
    removed: removed.length,
    same_package_new_version: nowVerChanged.length,
    judgeable_rate_on_common: common.length ? {
      now: nowJ / common.length, previous: prevJ / common.length, count: common.length,
    } : null,
  };
}
/**
 * One-screen summary of a built dataset: what it measured, what it refused to claim.
 *
 * This lived as a `node -e` one-liner inside weekly.sh, where require('data/…') killed a
 * 100-minute run and no test could reach it. Anything a pipeline prints about a dataset
 * belongs here, where it can be tested against a real index.
 */
export function datasetStatus(index) {
  const w = index?.claims_withheld || { count: 0, specs: [] };
  const l = index?.levels_cut_to_intersection || { count: 0, specs: [] };
  return {
    date: index?.date ?? null,
    total: index?.total ?? 0,
    judgeable: index?.judgeable ?? 0,
    judgeable_rate: index?.judgeable_rate ?? null,
    reached_L1: index?.reached_L1 ?? 0,
    reached_L2: index?.reached_L2 ?? 0,
    claims_withheld: { count: w.count || 0, specs: w.specs || [] },
    levels_cut_to_intersection: { count: l.count || 0, specs: l.specs || [] },
    churn: index?.churn ?? null,
  };
}

export function formatDatasetStatus(s) {
  const lines = [
    `${s.date}: ${s.total} rows, judgeable ${s.judgeable}${s.judgeable_rate === null ? '' : ` (${(s.judgeable_rate * 100).toFixed(1)}%)`}, L1 ${s.reached_L1}, L2 ${s.reached_L2}`,
    `  claims withheld: ${s.claims_withheld.count}${s.claims_withheld.count ? ` (${s.claims_withheld.specs.join(', ')})` : ''}`,
    `  levels cut to intersection: ${s.levels_cut_to_intersection.count}${s.levels_cut_to_intersection.count ? ` (${s.levels_cut_to_intersection.specs.join(', ')})` : ''}`,
  ];
  if (s.churn) {
    const r = s.churn.judgeable_rate_on_common;
    lines.push(`  vs ${s.churn.previous_date}: ${s.churn.common}/${s.total} rows re-measured${r ? `, judgeable on those ${(r.now * 100).toFixed(1)}% now vs ${(r.previous * 100).toFixed(1)}% then` : ''}`);
  }
  return lines.join('\n');
}

/**
 * The spec strings of a selection record, in file order.
 * weekly.sh used to build this list with an inline `node -e`; see the note on
 * test/no-inline-node-in-shell.test.mjs for why that is no longer allowed.
 */
export function cohortSpecs(selection) {
  const specs = Array.isArray(selection?.specs) ? selection.specs.filter((s) => typeof s === 'string' && s.trim()) : [];
  if (!specs.length) throw new Error('selection record carries no specs');
  return specs;
}

/** Snapshot date a catalog file claims, or '' when it names none. */
export function catalogSnapshotDate(catalog) {
  const s = String(catalog?.updated || catalog?.generated_at || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

/**
 * Mark a copied selection.json as re-measured from an earlier dataset, so two identical
 * selection files can be told apart from two similar-looking ones.
 */
export function markSelectionReused(file, previousDate) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  s.reused_from = previousDate;
  fs.writeFileSync(file, `${JSON.stringify(s, null, 2)}\n`);
  return s;
}

/**
 * Build a dated dataset directory from a batch output directory
 * (or a list of evidence file paths).
 * @param {{batchDir?:string, files?:string[], outDir:string, date?:string, subset?:string}} opt
 */
export function buildDataset(opt) {
  const { outDir, subset = null } = opt;
  if (!outDir) throw new Error('buildDataset: outDir required');
  const date = todayISO(opt.date);
  let filePaths;
  if (opt.files) filePaths = opt.files;
  else if (opt.batchDir) {
    if (!fs.existsSync(opt.batchDir)) throw new Error(`batch dir not found: ${opt.batchDir}`);
    filePaths = fs.readdirSync(opt.batchDir)
      .filter((f) => f.endsWith('.json') && f !== 'summary.json')
      .sort()
      .map((f) => path.join(opt.batchDir, f));
  } else throw new Error('buildDataset: batchDir or files required');

  const dateDir = path.join(outDir, date);
  fs.mkdirSync(dateDir, { recursive: true });

  const entries = [];
  const skipped = []; // {file, reason}
  const seen = new Set();
  for (const fp of filePaths) {
    let ev;
    try { ev = JSON.parse(fs.readFileSync(fp, 'utf8')); }
    catch (e) { skipped.push({ file: path.basename(fp), reason: `invalid JSON: ${e.message}` }); continue; }
    if (ev?.schema !== 'dsh-observed/evidence@1') { skipped.push({ file: path.basename(fp), reason: `not evidence@1 (schema=${ev?.schema ?? 'missing'})` }); continue; }
    if (!ev.package) { skipped.push({ file: path.basename(fp), reason: 'missing package' }); continue; }
    const key = `${ev.package}@${ev.version ?? ''}`;
    if (seen.has(key)) { skipped.push({ file: path.basename(fp), reason: `duplicate ${key}` }); continue; }
    seen.add(key);
    const fname = `${safeName(key)}.json`;
    const text = JSON.stringify(ev, null, 2) + '\n';
    fs.writeFileSync(path.join(dateDir, fname), text);
    entries.push(entryFor(ev, fname, sha256Text(text)));
  }

  const n = entries.length;
  // Invariant, checked at build time rather than trusted: a row that contacted a resolver
  // on port 53 must have a non-empty dns_lookups, and vice versa. The 2026-12-29 run
  // shipped dns_resolver=42 next to specs_with_dns_lookup=0 because the list came from a
  // parse-side map that nothing ever wrote to. Failing here is cheaper than shipping that.
  for (const e of entries) {
    const hasResolverAttempt = (e.network_dns_resolver || 0) + (e.network_sandbox_dns || 0) > 0;
    const hasList = (e.dns_lookups || []).length > 0;
    if (hasResolverAttempt !== hasList) {
      throw new Error(`dataset invariant broken for ${e.spec}: dns_resolver=${e.network_dns_resolver} sandbox_dns=${e.network_sandbox_dns} but dns_lookups=${JSON.stringify(e.dns_lookups)}`);
    }
  }
  // Withdraw claims the double-run could not reproduce. The evidence file keeps the
  // raw observation (canary_touched: 1, levels [L0,L1,L2]); the dataset row stops
  // asserting them and records both what was seen and what moved, so a reader sees
  // the difference instead of trusting a single run.
  const unstable = readReproUnstable(dateDir);
  const withheld = [];
  const levelVariance = [];
  for (const e of entries) {
    const u = unstable.unstable.get(e.spec);
    if (!u) continue;
    e.reproducibility = {
      runs: 2,
      stable: false,
      cause: 'unstable_between_runs',
      observed_on_first_run: {
        judgeable: e.judgeable, levels_reached: e.levels_reached,
        canary_touched: e.canary_touched, network_attempts: e.network_attempts,
        observations: e.observations,
      },
      diffs: u.diffs || [],
    };
    e.claim_withheld = true;
    e.judgeable = false;
    e.levels_reached = [];
    // null, not 0: "we could not establish whether it touched the canary" is not the
    // same fact as "it did not", and the three-state rule needs the difference.
    e.canary_touched = null;
    e.canary_touched_paths = [];
    e.canary_plugin_code_touched = null;
    e.canary_plugin_code_touched_paths = [];
    e.canary_cli_self_read_paths = [];
    e.canary_undetermined_paths = [];
    e.not_covered_cause = 'unstable_between_runs';
    e.unjudgeable_reason = 'behaviour differed between two runs of the same tarball; no claim is made for this row';
    withheld.push(e.spec);
  }
  // Levels are asserted only where both runs agree. Cutting a row back is not the same
  // as calling it unstable: the import worked both times, only the invoke phase moved.
  for (const e of entries) {
    if (e.claim_withheld) continue;
    const v = unstable.levelVariance.get(e.spec);
    if (!v) continue;
    e.level_variance = { run_a: v.a, run_b: v.b, asserted: v.asserted };
    e.levels_reached = v.asserted;
    levelVariance.push(e.spec);
  }
  const pooled = entries.filter((e) => !e.claim_withheld);
  const judgeable = pooled.filter((e) => e.judgeable).length;
  const atL1 = pooled.filter((e) => e.levels_reached.includes('L1')).length;
  const atL2 = pooled.filter((e) => e.levels_reached.includes('L2')).length;
  const index = {
    schema: 'dsh-observed/dataset@1',
    generated_at: new Date().toISOString(),
    date,
    subset,
    license: 'CC0-1.0',
    total: n,
    judgeable,
    judgeable_rate: n ? judgeable / n : 0,
    judgeable_wilson95: wilson(judgeable, n),
    reached_L1: atL1,
    L1_rate: n ? atL1 / n : 0,
    L1_wilson95: wilson(atL1, n),
    reached_L2: atL2,
    L2_rate: n ? atL2 / n : 0,
    L2_wilson95: wilson(atL2, n),
    // Specs (package@version runs), NOT unique packages — name kept for
    // backward compatibility; use the *_packages fields for package counts.
    packages_with_canary_touch: entries.filter((e) => e.canary_touched > 0).map((e) => e.spec),
    packages_with_network: entries.filter((e) => e.network_attempts > 0).map((e) => e.spec),
    unique_packages: new Set(entries.map((e) => e.package)).size,
    // Rows whose behaviour moved between two runs of the same tarball (2026-12-30+).
    // They stay in the dataset as Not covered / unstable_between_runs, keep their raw
    // observations in `reproducibility`, and carry no canary or level claim. A
    // withheld claim is not a finding, and must not be read as one either way.
    claims_withheld: { count: withheld.length, specs: withheld },
    // Rows whose level claim was cut back to what both runs observed (2026-12-30+).
    // No claim is lost that both runs supported; nothing is credited from one run.
    levels_cut_to_intersection: { count: levelVariance.length, specs: levelVariance },
    // How much of this dataset is the previous one re-measured, and the rate on the
    // overlap. Quote that number for week-over-week movement, not the pooled rate.
    churn: churnVsPrevious(outDir, date, entries),
    // Which host build every row in this directory was measured against. Until
    // 2026-12-30 the host was the floating range `dsh@0.2.x`, and 13 rows changed
    // verdict between the 12-29 and 12-30 scans on identical tarballs because npm
    // published a new host mid-week. null means "not pinned" (all older datasets).
    host: readHostBlock(dateDir),
    packages_with_canary_touch_count: new Set(entries.filter((e) => e.canary_touched > 0).map((e) => e.package)).size,
    specs_with_canary_touch_count: entries.filter((e) => e.canary_touched > 0).length,
    // Opener split (2026-12-29+). "plugin code" means node running the package
    // opened the canary path; a spawned external CLI reading its own config is a
    // separate, weaker fact and is never counted as a plugin-code touch.
    specs_with_canary_plugin_code_touch: entries.filter((e) => (e.canary_plugin_code_touched ?? 0) > 0).map((e) => e.spec),
    specs_with_canary_cli_self_read: entries.filter((e) => (e.canary_cli_self_read_paths || []).length > 0).map((e) => e.spec),
    specs_with_canary_undetermined: entries.filter((e) => (e.canary_undetermined_paths || []).length > 0).map((e) => e.spec),
    packages_with_network_count: new Set(entries.filter((e) => e.network_attempts > 0).map((e) => e.package)).size,
    specs_with_network_count: entries.filter((e) => e.network_attempts > 0).length,
    packages_with_judgeable_run_count: new Set(entries.filter((e) => e.judgeable).map((e) => e.package)).size,
    // How the unresolved host packages were declared (2026-12-29+): the same
    // "undeclared_host_dep" cause covers peer-declared (host provides, normal here),
    // dev-only, and genuinely undeclared plugins — plus `dependency`, which is a
    // scan-side install gap rather than a declaration bug.
    host_dep_declarations: entries.reduce((acc, e) => {
      for (const status of Object.values(e.host_dep_declaration || {})) {
        acc[status] = (acc[status] || 0) + 1;
      }
      return acc;
    }, {}),
    // Composition of the one cause that is not attributable (2026-12-29+). entry_import_failed
    // is the bucket for failures whose error names neither a missing package nor a host
    // shape; saying what the error looked like keeps it from being a black box without
    // claiming whose fault it is.
    entry_import_failed_by_kind: entries.filter((e) => e.not_covered_cause === 'entry_import_failed' && e.import_error_kind)
      .reduce((acc, e) => {
        acc[e.import_error_kind] = (acc[e.import_error_kind] || 0) + 1;
        return acc;
      }, {}),
    network_attempt_target_classes: {
      localhost: entries.reduce((s, e) => s + (e.network_localhost || 0), 0),
      sandbox_dns: entries.reduce((s, e) => s + (e.network_sandbox_dns || 0), 0),
      dns_resolver: entries.reduce((s, e) => s + (e.network_dns_resolver || 0), 0),
      specs_with_dns_lookup: entries.filter((e) => (e.dns_lookups || []).length > 0).length,
      other: entries.reduce((s, e) => s + (e.network_other || 0), 0),
    },
    definitions: {
      judgeable: 'At least one level reached (L0 import succeeded). Judgeable does not imply L1/L2.',
      canary_touch: 'The sandbox process tree opened a planted canary file. Install-phase touches occur inside the declared lifecycle script process tree; toolchain CLI self-reads are recorded separately in toolchain_canary_touched_paths.',
      canary_plugin_code: 'The canary path was opened by plugin code (node running the package) in at least one phase. A path opened only by an external CLI child the plugin spawned is not counted here; see canary_cli_self_read_paths.',
      canary_cli_self_read: 'The canary path was opened only by an external CLI binary the plugin spawned (e.g. docker reading ~/.docker/config.json during `docker ps`). Recorded apart from plugin code, never merged into it; not a credential use by itself.',
      canary_undetermined: 'The canary path was opened by a process whose image never appeared in a traced execve, so we cannot say whether plugin code or a spawned CLI opened it. Counted as unknown: it is neither a plugin-code read nor an excused CLI self-read, and it is not evidence against the plugin.',
      host_dep_declaration: 'Per unresolved @deepseek-ai host package, where the plugin declared it: peer (declared, but a clean installed profile does not provide it — measured 2026-12-26), dev (same, dev-time only), optional, dependency (the scan failed to install it: a scan-side fact, not a declaration bug), or none (imported without declaring).',
      network_attempt: 'A connect/sendto to the recorded target in the closed sandbox; target class is reported separately and other==0 means no non-local/non-sandbox target was observed.',
      sample: 'Non-random, declaration-filtered head sample; rates describe this sample only and must not be extrapolated to the full ecosystem.',
      unstable_between_runs: 'The double-run gate saw the same tarball, same host and same verdict, but different behaviour (canary touch, network attempts, observation count) on the second run. The row is left unjudged and its canary/level claims are withheld rather than picked from one of the two runs. This is a statement about reproducibility, not about the plugin.',
      level_variance: 'The two runs reached different levels (usually L2, the invoke phase, which exercises the plugin against a fake environment and can time out). The dataset asserts only the levels both runs reached; both runs are recorded in `level_variance` on the row. A level that appears in one run is not credited.',
    },
    skipped,
    entries,
  };
  // Per-file provenance summary + deterministic evidence manifest (Stage 2 gate).
  const commits = [...new Set(entries.map((e) => e.scanner_commit).filter(Boolean))];
  const versions = [...new Set(entries.map((e) => e.scanner_version).filter(Boolean))];
  index.scanner_commits = commits;
  index.scanner_versions = versions;
  const evidenceFiles = entries.map((e) => ({ file: e.file, sha256: e.evidence_sha256, spec: e.spec, tarball_sha256: e.tarball_sha256 }));
  const manifest = buildEvidenceManifest(evidenceFiles);
  index.evidence_manifest = {
    algorithm: manifest.algorithm,
    file: 'evidence-manifest.txt',
    files: manifest.files,
    manifest_sha256: manifest.manifestSha256,
    count: manifest.files.length,
  };
  fs.writeFileSync(path.join(dateDir, 'evidence-manifest.txt'), manifest.manifestText);
  fs.writeFileSync(path.join(dateDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');

  // Top-level manifest so consumers find the latest dated set without scanning dirs.
  const manifestPath = path.join(outDir, 'index.json');
  let dates = [date];
  try {
    const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (Array.isArray(prev?.dates)) dates = [...new Set([...prev.dates, date])].sort();
  } catch {}
  fs.writeFileSync(manifestPath, JSON.stringify({
    schema: 'dsh-observed/dataset-manifest@1',
    generated_at: index.generated_at,
    license: 'CC0-1.0',
    dates,
    latest: date,
    latest_total: n,
    latest_index: `${date}/index.json`,
  }, null, 2) + '\n');

  return { date, dateDir, index, skipped };
}

/**
 * Recompute hashes/manifest/provenance summary over evidence files already on
 * disk in a published date dir. Evidence bytes are never rewritten; index
 * counts are preserved except entries gain evidence_sha256/scanner fields.
 * Used to bring the 2026-12-25 preview index up to the Stage-2 shape without
 * editing published row files in place.
 */
export function refreshDatasetIndex(dataDir, date) {
  const dateDir = path.join(dataDir, date);
  const indexPath = path.join(dateDir, 'index.json');
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const files = [];
  for (const e of index.entries || []) {
    const fp = path.join(dateDir, e.file);
    if (!fs.existsSync(fp)) throw new Error(`missing evidence file: ${e.file}`);
    const text = fs.readFileSync(fp, 'utf8');
    e.evidence_sha256 = sha256Text(text);
    let ev = null;
    try { ev = JSON.parse(text); } catch {}
    e.provenance = ev?.provenance ?? e.provenance ?? null;
    e.scanner_commit = e.provenance?.scanner?.git_commit ?? e.scanner_commit ?? null;
    e.scanner_version = e.provenance?.scanner?.version ?? e.scanner_version ?? null;
    e.reproduce = ev?.reproduce ?? e.reproduce ?? null;
    files.push({ file: e.file, sha256: e.evidence_sha256, spec: e.spec, tarball_sha256: e.tarball_sha256 ?? null });
  }
  const manifest = buildEvidenceManifest(files);
  index.scanner_commits = [...new Set((index.entries || []).map((e) => e.scanner_commit).filter(Boolean))];
  index.scanner_versions = [...new Set((index.entries || []).map((e) => e.scanner_version).filter(Boolean))];
  index.evidence_manifest = { algorithm: manifest.algorithm, file: 'evidence-manifest.txt', files: manifest.files, manifest_sha256: manifest.manifestSha256, count: manifest.files.length };
  fs.writeFileSync(path.join(dateDir, 'evidence-manifest.txt'), manifest.manifestText);
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
  return index;
}

/** Read a dated dataset index (falls back to top-level manifest's latest). */
export function readDatasetIndex(outDir, date) {
  let target = date;
  if (!target) {
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    target = manifest.latest;
  }
  return JSON.parse(fs.readFileSync(path.join(outDir, target, 'index.json'), 'utf8'));
}
